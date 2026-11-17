# MR.H Studio LMS

This project keeps the supplied course portal as its authenticated learning UI and adds a Node.js/Express API, MongoDB persistence, filesystem course discovery, Mux playback authorization, student practice submissions, and a configurable NVIDIA-compatible evaluator.

## Current development status

- The only supplied catalog data is the eight course documents in `mh-study-hub.LMS.json`. The importer inserts missing IDs only and leaves existing course documents unchanged.
- MongoDB, Mux, and NVIDIA credentials are not present in this workspace. The backend is ready to use them from environment variables, but database-backed flows cannot run until `MONGODB_URI` and `JWT_SECRET` are set.
- The referenced `./Project-1/courses/...` directories are not present. Filesystem discovery returns an unavailable state until the paths exist; it does not generate lessons or sample resources.
- The Mux collection has no mappings yet. Add the actual course/lesson-to-playback IDs after course videos have been indexed and added to Mux.
- The AI model is intentionally not selected. `NVIDIA_API_ENDPOINT`, `NVIDIA_MODEL`, and `NVIDIA_API_KEY` are required for evaluations.
- Practice answers are sent to the configured external AI provider only after the student confirms the disclosure in the portal. Students should not submit sensitive personal information as practice answers.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env`. Set a random `JWT_SECRET` of at least 32 characters and, when ready, `MONGODB_URI`. Do not commit `.env`.
4. With `MONGODB_URI` set, import the supplied course catalog with `npm run import:courses`. It uses `$setOnInsert`; existing course records are not updated.
5. Place each course folder at the exact source path listed in `compose.yaml`; do not substitute a parent directory.
6. Run `npm run verify:course-sources` to reject missing or symlinked course sources.
7. Run `docker compose up --build`, then open `http://localhost:4000`.
8. Run `docker compose exec lms npm run verify:course-isolation` to check the live mounts and file access.

Without MongoDB configured, the development server still serves the login UI and `/health` reports a degraded state; database-backed APIs return HTTP 503 with a configuration message. In production, the service refuses to start without both `MONGODB_URI` and a strong `JWT_SECRET`, and verifies that every configured course mount is read-only. In development only, an unset JWT secret is replaced with an ephemeral random secret, so sessions do not survive a server restart. `/health` reports integration configuration status without returning secret values. Running the server directly does not expose course content.

## Course filesystem format

The catalog's existing `localPath` values are preserved and treated only as exact references paired with the corresponding MongoDB course IDs in `src/course-mounts.js`. The application never resolves those values against a general filesystem root. Compose mounts each course directory separately, read-only, at `/course-content/<course-id>`; it does not mount the catalog's parent directories. The supplied source paths are:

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

The existing `Course` collection is reused with its supplied `_id`, `courseName`, and `localPath` fields. The Mongoose course schema is non-strict to avoid dropping compatible fields already in a database.

New collections are created by normal application use:

| Collection | Purpose |
| --- | --- |
| `students` | Hashed credentials, generated student/login ID, and registered `courseId` |
| `lessonprogresses` | Student/course/lesson completion and playback progress |
| `dailylearnings` | Per-student Asia/Kolkata daily completion and active reservation counters |
| `playbacksessions` | Individual playback heartbeats, completion, and reservation cleanup |
| `muxmappings` | Explicit course/lesson IDs mapped to Mux playback IDs and public/signed policy |
| `practicesubmissions` | Student answers, evaluation status, and saved reports |
| `studentactivities` | Student-owned bookmarks, notes, ratings, and course favorites |

Unique and lookup indexes are declared in `src/models.js` and are built by Mongoose when the app connects. Existing records are not migrated or rewritten. The course import is a separate, insert-only operation.

## Mux configuration and mapping

Set `MUX_SIGNING_KEY_ID` and `MUX_SIGNING_PRIVATE_KEY` for signed playback. Use the private key value returned by Mux (base64-encoded PEM) or PEM text; it stays on the server. Only a time-limited playback JWT for the mapped lesson is returned to the browser. Mappings use the `MuxMapping` collection and must be created from actual Mux values, for example:

```json
{
  "courseId": "<existing Course ObjectId>",
  "lessonId": "<24-character ID returned by course discovery>",
  "playbackId": "<actual Mux playback ID>",
  "policy": "signed"
}
```

Mappings can be inserted through the MongoDB Atlas UI or an authorized administrative migration. A missing mapping is reported as unavailable; local video names are never treated as Mux IDs. Public playback is supported only when explicitly mapped with `policy: "public"`.

The player requests playback only when an authenticated student selects an eligible lesson. The backend checks ownership, sequential prerequisites, Mux mapping, and the per-student daily limit. Completion requires an ended Mux playback and server-recorded playback heartbeats; a click or play event alone does not complete a lesson. Daily reservations are atomic and capped at four per Asia/Kolkata calendar day; expired abandoned reservations are released after two hours. Token expiry must be configured long enough for the longest asset.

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
| `POST` | `/api/auth/register` | Register, hash password, assign Student ID, save course reference |
| `POST` | `/api/auth/login` | Authenticate Student ID and password |
| `GET` | `/api/auth/me` | Authenticated student identity |
| `POST` | `/api/auth/logout` | Clear the session cookie |
| `GET` | `/api/courses/my-course/content` | Discover enrolled course modules, lessons, resources, and progress |
| `GET` | `/api/courses/my-course/resources/:resourceId` | Authenticated course resource streaming |
| `GET` | `/api/learning/progress` | Student lesson progress and daily quota |
| `GET` | `/api/learning/next-videos` | Next two lesson queue entries |
| `POST` | `/api/learning/video/start` | Authorize Mux playback and atomically reserve a daily slot |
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

- Passwords use bcrypt hashing; session JWTs are HTTP-only, same-site cookies.
- Authentication endpoints are rate-limited, request bodies are schema-validated, and student resources are scoped server-side.
- `helmet` headers and an origin check protect browser requests. Serve behind HTTPS in production and set `NODE_ENV=production`, `APP_ORIGIN`, and a strong `JWT_SECRET`.
- Course sources are individually bind-mounted read-only and are not included in the Docker build context. MongoDB, Mux, and NVIDIA credentials are supplied through `.env`; they are not mounted into course directories.
- MongoDB Atlas connection, real course folders, Mux asset mapping, and NVIDIA model selection remain deployment configuration tasks. Password recovery also needs an email provider before it can be enabled.
