# MR.H Studio LMS

This project keeps the supplied course portal as its authenticated learning UI and adds a Node.js/Express API, MongoDB persistence, filesystem course discovery, Mux playback authorization, student practice submissions, and a configurable NVIDIA-compatible evaluator.

## Deployment configuration

- The application reads courses from the existing MongoDB `LMS` collection and admissions from `admissions`. No JSON course catalog or student registration flow is used.
- Database-backed flows require `MONGODB_URI` and `JWT_SECRET`; Mux and NVIDIA integrations are configured separately.
- The referenced `./Project-1/courses/...` directories are not present. Filesystem discovery returns an unavailable state until the paths exist; it does not generate lessons or sample resources.
- Mux mappings are created automatically as students reach their next lessons. The server securely streams local lesson files to Mux and records each asset's preparation state; daily cleanup removes previous-day watched assets when no playback session is active.
- The AI model is intentionally not selected. `NVIDIA_API_ENDPOINT`, `NVIDIA_MODEL`, and `NVIDIA_API_KEY` are required for evaluations.
- Practice answers are sent to the configured external AI provider only after the student confirms the disclosure in the portal. Students should not submit sensitive personal information as practice answers.

## Run locally

1. Install Node.js 24 or newer.
2. Run `npm ci`.
3. Copy `.env.example` to `.env`. Set `MONGODB_URI`, `MONGODB_DB_NAME` (the student platform uses `mh-study-hub`), and a random `JWT_SECRET` of at least 32 characters. Do not commit `.env`.
4. Ensure the eight existing `LMS` course documents use the IDs and `localPath` values in `src/course-mounts.js`.
5. Place each course folder at the exact source path listed in `compose.yaml`; do not substitute a parent directory.
6. Run `npm run verify:course-sources` to reject missing or symlinked course sources.
7. Run `docker compose up --build`, then open `http://localhost:4000`.
8. Run `docker compose exec lms npm run verify:course-isolation` to check the live mounts and file access.

The login accepts an existing `students.email` and checks the `passwordHash` plus `passwordSalt` using the same Node.js scrypt parameters as the student provisioning service. Only active, fully provisioned student records can log in; no public account creation endpoint or UI is available. Set or reset a student password from a private terminal with `npm run set-student-password -- <email>`. After login, the account dialog lets the student change their password and enrolled course. Course choices are restricted to records with configured, read-only course mounts.

Payment proof paths in admissions are served only to the matching logged-in admission. Docker stores the files in the persistent `lms-uploads` volume at `/app/uploads`; copy existing files into that volume under their saved relative paths (for example `Payments/<admission-id>/payment-proofs/...`). No original host upload directory was available when this integration was added.

Without MongoDB configured, the development server still serves the login UI and `/health` reports a degraded state; database-backed APIs return HTTP 503 with a configuration message. In production, the service refuses to start without both `MONGODB_URI` and a strong `JWT_SECRET`, and verifies that every configured course mount is read-only. In development only, an unset JWT secret is replaced with an ephemeral random secret, so sessions do not survive a server restart. `/health` reports integration configuration status without returning secret values. Running the server directly does not expose course content.

Run `npm run dev` for local work. Its Node watch scope is restricted to `src`, so edits to static files under `public` or dependencies under `node_modules` do not restart the server. Those static files are served on the next browser request. Production runs `node src/server.js` without a file watcher.

## Course filesystem format

Each `LMS` document's `localPath` is treated only as an exact reference paired with its MongoDB course ID in `src/course-mounts.js`. The application never resolves those values against a general filesystem root. Compose mounts each course directory separately, read-only, at `/course-content/<course-id>`; it does not mount parent directories. The configured source paths are:

```text
Project-1/
  courses/
    Basic of Python/
      Module 1/
        01 - Introduction.mp4
        01 - Introduction.pdf
        01 - Introduction.practice.json
```

Only the eight exact course directories are mounted. `create_host_path: false` prevents Compose from silently creating absent source directories. The container runs as an unprivileged user with a read-only root filesystem, no added capabilities, and no Docker socket or credential-bearing course mounts.

Direct child directories containing videos become modules, ordered naturally by name. Video files found under those directories become lessons; a video directly at the course root is reported for review rather than assigned a fabricated module. PDFs and supported documents, spreadsheets, presentations, source files, images, archives, and data files become resources, never lessons. A resource with the same normalized basename as a video is associated to that lesson; other resources remain at module or course level.

The discovery service does not move course assets and does not expose local filesystem paths to students. No course directories are created by this project.

An optional `<video-basename>.lesson.json` sidecar can provide only real lesson metadata:

```json
{
  "title": "Title supplied by the course author",
  "description": "Description supplied by the course author",
  "durationSeconds": 420
}
```

Missing metadata is left blank rather than inferred or fabricated. Malformed sidecars are reported as content errors.

### Optional practice metadata

Place a JSON sidecar next to a lesson video, named `<video-basename>.practice.json`. It must contain explicit questions and rubrics; a missing or invalid sidecar makes AI submission unavailable for that lesson. Example:

```json
{
  "questions": [
    {
      "id": "q1",
      "prompt": "Describe the expected solution.",
      "requirements": ["Address the stated input", "Explain the result"],
      "maxScore": 10,
      "rubric": [
        { "criterion": "Meets the requirements", "points": 6 },
        { "criterion": "Explains the approach", "points": 4 }
      ],
      "referenceAnswer": "Add the course author's expected answer here."
    }
  ]
}
```

Practice PDFs are discovered from actual files and unlocked after lesson completion. No PDF upload feature or student-code execution is provided.

## MongoDB collections and relationships

The existing `LMS` collection is reused with its `_id`, `courseName`, and `localPath` fields. The Mongoose course schema is non-strict to avoid dropping compatible fields already in the database.

The existing `students` collection is the login source. Existing student records keep their fields and use the provisioning app's `passwordHash`, `passwordSalt`, `status`, and `course` fields. The `admissions` collection remains the source of related admission/payment details. Other activity collections are created by normal application use:

| Collection | Purpose |
| --- | --- |
| `students` | Existing student accounts, scrypt password hashes/salts, status, and course |
| `admissions` | Related admission and payment records |
| `lessonprogresses` | Student/course/lesson completion and playback progress |
| `dailylearnings` | Per-student Asia/Kolkata daily completion and active reservation counters |
| `playbacksessions` | Individual playback heartbeats, completion, and reservation cleanup |
| `muxmappings` | Course/lesson asset IDs, playback IDs, public/signed policy, and upload/preparation status |
| `practicesubmissions` | Student answers, evaluation status, and saved reports |
| `studentactivities` | Student-owned bookmarks, notes, ratings, and course favorites |

Unique and lookup indexes for LMS activity are declared in `src/models.js` and built when the app connects. The admissions collection does not get automatic indexes or schema rewrites.

## Mux configuration and mapping

Set `MUX_TOKEN_ID` and `MUX_TOKEN_SECRET` to enable server-side direct uploads and daily deletion of previous-day watched assets, and set `MUX_SIGNING_KEY_ID` and `MUX_SIGNING_PRIVATE_KEY` for signed playback. Use the private key value returned by Mux (base64-encoded PEM) or PEM text; it stays on the server. Only a time-limited playback JWT for a ready, signed asset is returned to the browser. Automatic uploads use Mux Direct Uploads, stream from the authorized read-only lesson path, and persist `assetId`, `playbackId`, `policy`, and `status` (`uploading`, `ready`, `error`, `deleting`, `deleted`) in `MuxMapping`. Concurrent login, queue, and playback requests share the same per-course/lesson mapping and cannot start duplicate uploads. A video still preparing is shown as such in the player, which polls until ready. Daily cleanup considers lessons with playback activity on the previous Asia/Kolkata calendar day, preserves assets with an active session, and marks successfully removed (or already missing) Mux assets as `deleted`; selecting such a lesson queues a fresh upload. Existing manual mappings remain supported; a ready mapping has this shape:

```json
{
  "courseId": "<existing Course ObjectId>",
  "lessonId": "<24-character ID returned by course discovery>",
  "assetId": "<actual Mux asset ID>",
  "playbackId": "<actual Mux playback ID>",
  "policy": "signed",
  "status": "ready"
}
```

Mappings can still be inserted through the MongoDB Atlas UI or an authorized administrative migration. Local video names are never treated as Mux IDs. Public playback is supported only when explicitly mapped with `policy: "public"`.

The player requests playback automatically for the first unlocked lesson when the portal loads and when an authenticated student selects an unlocked lesson, including previously completed lessons. On login and dashboard load, the server prepares at most the next three uncompleted lessons in the background. The backend checks ownership, sequential prerequisites, ready Mux mapping, and the per-student daily limit. Re-watching a completed lesson does not reserve or consume a daily slot. Completion requires an ended Mux playback and server-recorded playback heartbeats; a click or play event alone does not complete a lesson. New lesson reservations are atomic and capped at three per Asia/Kolkata calendar day; after the third completion the portal says, "You have completed today's 3 lessons. The next 3 videos will unlock tomorrow." Expired abandoned reservations are released after two hours. Token expiry must be configured long enough for the longest asset.

The playback implementation uses the official Mux Player web component in the existing player area. Mux currently describes this component as being in maintenance mode and recommends Video.js for new projects; swapping the browser adapter does not change the backend mapping or authorization APIs. See [Mux secure playback](https://www.mux.com/docs/guides/secure-video-playback) and [Mux Player for web](https://www.mux.com/docs/guides/mux-player-web).

## NVIDIA evaluation

Set:

```text
NVIDIA_API_KEY=<secret>
NVIDIA_API_ENDPOINT=<full HTTPS OpenAI-compatible chat-completions endpoint>
NVIDIA_API_ALLOWED_HOSTS=integrate.api.nvidia.com
NVIDIA_MODEL=<selected model identifier>
```

The adapter sends course and lesson titles, lesson practice questions, explicit rubrics, and student answers to the configured endpoint using NVIDIA NIM's OpenAI-compatible chat-completions shape. The portal requires explicit confirmation before sending a new submission or retry to that external service, and the API rejects requests without that confirmation. Requests are restricted to HTTPS on an explicitly allow-listed host (the default is `integrate.api.nvidia.com`); redirects are rejected. Students should not include sensitive personal information in answers. Reports are validated against the rubric maxima and stored with the submission. It does not execute submitted code or claim test results. If the provider is not configured, submissions are still saved and can be retried after configuration; no sample score is returned. See [NVIDIA NIM API reference](https://docs.nvidia.com/nim/large-language-models/latest/reference/api-reference.html).

## API outline

All student-specific routes require the HTTP-only session cookie and derive the student/course from that identity; clients cannot choose another course or student.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/courses` | Available MongoDB courses for registration |
| `POST` | `/api/auth/login` | Authenticate an existing admission email and password |
| `GET` | `/api/auth/me` | Authenticated student identity |
| `POST` | `/api/auth/password` | Change the signed-in admission's password |
| `PUT` | `/api/auth/course` | Change the signed-in admission's course |
| `POST` | `/api/auth/logout` | Clear the session cookie |
| `GET` | `/api/uploads/:path` | Stream the signed-in admission's own payment proof |
| `GET` | `/api/courses/my-course/content` | Discover enrolled course modules, lessons, resources, and progress |
| `GET` | `/api/courses/my-course/resources/:resourceId` | Authenticated course resource streaming |
| `GET` | `/api/learning/progress` | Student lesson progress and daily quota |
| `GET` | `/api/learning/next-videos` | Next three uncompleted lesson queue entries and Mux preparation states |
| `POST` | `/api/learning/video/start` | Prepare or authorize Mux playback; reserve a daily slot only for a new completion |
| `POST` | `/api/learning/video/progress` | Persist playback heartbeat |
| `POST` | `/api/learning/video/complete` | Verify and persist completion |
| `POST` | `/api/learning/video/stop` | Release an abandoned active reservation |
| `PUT` | `/api/learning/bookmarks/:lessonId` | Toggle student-owned bookmark |
| `GET` | `/api/learning/activity` | List student-owned notes and bookmarks |
| `POST/DELETE` | `/api/learning/notes`, `/api/learning/notes/:noteId` | Create/delete student-owned note |
| `POST` | `/api/learning/rating` | Save course rating |
| `PUT` | `/api/learning/favourite` | Toggle course favorite |
| `GET` | `/api/practice/:lessonId` | Retrieve unlocked practice metadata and PDFs |
| `POST` | `/api/practice/submit` | Save answers and request AI evaluation |
| `GET` | `/api/practice/submissions` | List own submissions |
| `GET/POST` | `/api/practice/submissions/:submissionId`, `/api/practice/submissions/:submissionId/evaluate` | Read or retry own evaluation |
| `GET` | `/api/analytics/student` | Actual course, progress, practice, and activity analytics |
| `GET` | `/health` | Service and integration configuration status |

## Security and deployment notes

- Student passwords use scrypt with per-account salts; session JWTs are HTTP-only, same-site cookies.
- Authentication endpoints are rate-limited, request bodies are schema-validated, and student resources are scoped server-side.
- `helmet` headers and an origin check protect browser requests. Serve behind HTTPS in production and set `NODE_ENV=production`, `APP_ORIGIN`, and a strong `JWT_SECRET`.
- Payment proof images are private, admission-owned files; do not make the uploads volume public or share it between unrelated applications.
- Course sources are individually bind-mounted read-only and are not included in the Docker build context. MongoDB, Mux, and NVIDIA credentials are supplied through `.env`; they are not mounted into course directories.
- MongoDB Atlas connection, real course folders, Mux asset mapping, and NVIDIA model selection remain deployment configuration tasks. Password recovery also needs an email provider before it can be enabled.
