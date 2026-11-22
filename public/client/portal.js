import '/vendor/mux-player.js';

const state = {
  student: null,
  course: null,
  modules: [],
  lessons: [],
  resources: [],
  activities: [],
  activeLesson: null,
  playerSessionId: null,
  analytics: null,
  speed: 1,
  rating: 0,
  progressTimer: null,
  playbackPoll: null,
  pendingResumeLessonId: null
};

const byId = id => document.getElementById(id);
const player = byId('mux-player');

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers
    }
  });
  const body = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new Error(body?.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return body;
}

function showToast(message, type = 'info') {
  const container = byId('toast-container');
  const toast = document.createElement('div');
  toast.className = `px-4 py-2.5 rounded-xl bg-[#0B101E]/95 backdrop-blur-md border ${
    type === 'success' ? 'border-emerald-500/40 text-emerald-300' : 'border-blue-500/40 text-blue-200'
  } shadow-xl text-xs font-medium flex items-center gap-2 pointer-events-auto`;
  const dot = document.createElement('span');
  dot.className = `w-2 h-2 rounded-full ${type === 'success' ? 'bg-emerald-400' : 'bg-blue-400'}`;
  const text = document.createElement('span');
  text.textContent = message;
  toast.append(dot, text);
  container.append(toast);
  window.setTimeout(() => toast.remove(), 3500);
}

function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function cleanLessonTitle(value) {
  const title = String(value || '')
    .replace(/\.(?:mp4|m4v|mkv|webm|mov)$/i, '')
    .replace(/(?:[-_ ]+[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|[-_ ]+[a-f\d]{16,64})$/i, '')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return title ? title.charAt(0).toLocaleUpperCase() + title.slice(1) : 'Untitled lesson';
}

function updateTimeline() {
  if (!player || !Number.isFinite(player.duration) || !player.duration) return;
  const current = Number(player.currentTime) || 0;
  const duration = Number(player.duration);
  byId('video-progress-fill').style.width = `${Math.min(100, current / duration * 100)}%`;
  byId('video-timestamp').textContent = `${formatTime(current)} / ${formatTime(duration)}`;
  byId('about-current-time').textContent = formatTime(current);
  byId('about-total-time').textContent = formatTime(duration);
  byId('note-current-timestamp').textContent = formatTime(current);
}

function currentTimeStamp() {
  return Math.max(0, Math.floor(Number(player?.currentTime) || 0));
}

function lessonById(id) {
  return state.lessons.find(lesson => lesson.id === id);
}

function setPlayerMessage(text) {
  byId('video-empty-state').textContent = text;
  byId('video-empty-state').classList.remove('hidden');
}

function updateCompletionButton() {
  const button = byId('mark-complete-btn');
  const icon = byId('mark-complete-icon');
  const text = byId('mark-complete-text');
  const complete = state.activeLesson?.progress?.completed === true;
  button.disabled = true;
  text.textContent = complete ? 'Completed' : 'Completion is tracked during playback';
  icon.setAttribute('data-lucide', complete ? 'check-circle-2' : 'circle');
  button.className = `h-9 px-4 rounded-full border text-xs font-semibold flex items-center gap-2 transition-all duration-200 ${
    complete ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400' :
      'bg-[#060913] border-[#1E293B] text-slate-400'
  }`;
  if (window.lucide) window.lucide.createIcons();
}

function updateBookmarkButton() {
  const saved = state.activities.some(item => item.type === 'bookmark' && item.lessonId === state.activeLesson?.id);
  const icon = byId('lesson-bookmark-icon');
  icon.classList.toggle('text-blue-400', saved);
  icon.classList.toggle('fill-current', saved);
}

function lessonIsUnlocked(lesson) {
  const index = state.lessons.findIndex(item => item.id === lesson.id);
  return index >= 0 && state.lessons.slice(0, index).every(item => item.progress?.completed);
}

function renderSyllabus(filter = '') {
  const container = byId('syllabus-accordion');
  const query = filter.trim().toLocaleLowerCase();
  container.replaceChildren();
  for (const [moduleIndex, module] of state.modules.entries()) {
    const matching = module.lessons.filter(lesson =>
      `${lesson.title} ${module.title}`.toLocaleLowerCase().includes(query)
    );
    if (query && !matching.length) continue;

    const section = document.createElement('section');
    const header = document.createElement('button');
    header.className = 'w-full px-4 py-3.5 flex items-start justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors';
    const titleWrap = document.createElement('span');
    titleWrap.className = 'flex items-start gap-3 min-w-0';
    const number = document.createElement('span');
    number.className = 'text-xs font-extrabold font-mono text-slate-400 mt-0.5';
    number.textContent = String(moduleIndex + 1).padStart(2, '0');
    const titleBlock = document.createElement('span');
    titleBlock.className = 'min-w-0';
    const title = document.createElement('span');
    title.className = 'block text-xs sm:text-[13px] font-bold text-slate-100 leading-snug theme-text-primary';
    title.textContent = module.title;
    const count = document.createElement('span');
    count.className = 'block text-[11px] text-slate-400 mt-0.5';
    const resourceCount = module.resources.length + module.lessons.reduce((sum, lesson) => sum + lesson.resources.length, 0);
    count.textContent = `${module.lessons.length} lessons · ${resourceCount} resources`;
    titleBlock.append(title, count);
    titleWrap.append(number, titleBlock);
    const arrow = document.createElement('span');
    arrow.className = 'text-slate-400';
    arrow.textContent = '⌄';
    header.append(titleWrap, arrow);

    const list = document.createElement('div');
    list.className = 'bg-[#060913]/60 border-t border-[#1E293B]/60 py-1.5 space-y-0.5';
    for (const lesson of matching) {
      const unlocked = lessonIsUnlocked(lesson);
      const selected = lesson.id === state.activeLesson?.id;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-all border-l-2 ${
        selected ? 'bg-blue-500/10 border-blue-500 text-white' : 'border-transparent hover:bg-slate-800/40 text-slate-300'
      }`;
      const left = document.createElement('span');
      left.className = 'flex items-center gap-2.5 min-w-0';
      const icon = document.createElement('span');
      icon.className = lesson.progress?.completed ? 'text-emerald-400' : unlocked ? 'text-blue-400' : 'text-slate-600';
      icon.textContent = lesson.progress?.completed ? '✓' : unlocked ? '▶' : '•';
      const lessonTitle = document.createElement('span');
      lessonTitle.className = `text-xs font-medium truncate ${selected ? 'text-blue-300 font-semibold' : 'theme-text-secondary'}`;
      lessonTitle.textContent = lesson.title;
      left.append(icon, lessonTitle);
      const label = document.createElement('span');
      label.className = 'text-[10px] font-mono text-slate-400 shrink-0';
      label.textContent = lesson.progress?.completed ? 'Complete' : unlocked ? 'Video' : 'Locked';
      item.append(left, label);
      item.addEventListener('click', () => selectLesson(lesson.id));
      list.append(item);
    }
    let expanded = !query && moduleIndex === 0;
    header.addEventListener('click', () => {
      expanded = !expanded;
      list.classList.toggle('hidden', !expanded);
      arrow.textContent = expanded ? '⌃' : '⌄';
    });
    list.classList.toggle('hidden', !expanded);
    section.append(header, list);
    container.append(section);
  }
}

function renderResources(resources) {
  const container = byId('resources-list');
  container.replaceChildren();
  if (!resources.length) {
    const empty = document.createElement('p');
    empty.className = 'text-xs text-slate-400';
    empty.textContent = 'No resources are available for this lesson.';
    container.append(empty);
    return;
  }
  for (const resource of resources) {
    const card = document.createElement('div');
    card.className = 'p-4 rounded-xl bg-[#0B101E] border border-[#1E293B] flex items-center justify-between gap-3 theme-card';
    const details = document.createElement('div');
    details.className = 'flex items-center gap-3 min-w-0';
    const icon = document.createElement('span');
    icon.className = 'w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0';
    icon.textContent = resource.type === 'code' ? '{ }' : resource.type === 'pdf' ? 'PDF' : '▤';
    const text = document.createElement('span');
    text.className = 'truncate';
    const title = document.createElement('span');
    title.className = 'block text-xs font-semibold text-slate-200 truncate theme-text-primary';
    title.textContent = resource.title;
    const type = document.createElement('span');
    type.className = 'block text-[11px] text-slate-400';
    type.textContent = `${resource.type} resource`;
    text.append(title, type);
    details.append(icon, text);
    const link = document.createElement('a');
    link.className = 'p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors';
    link.href = `/api/courses/my-course/resources/${encodeURIComponent(resource.id)}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Open';
    link.setAttribute('aria-label', `Open ${resource.filename}`);
    card.append(details, link);
    container.append(card);
  }
}

async function renderPractice(lesson) {
  const panel = byId('practice-panel');
  panel.replaceChildren();
  if (!lesson.progress?.completed) {
    panel.textContent = 'Complete this lesson to unlock its practice materials and submission form.';
    return;
  }
  try {
    const practice = await api(`/api/practice/${encodeURIComponent(lesson.id)}`);
    if (practice.resources.length) {
      for (const resource of practice.resources) {
        const link = document.createElement('a');
        link.className = 'inline-flex mr-3 mb-3 px-3 py-2 rounded-lg bg-blue-600/20 border border-blue-500/30 text-blue-300';
        link.href = `/api/courses/my-course/resources/${encodeURIComponent(resource.id)}`;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = `Open ${resource.filename}`;
        panel.append(link);
      }
    }
    if (!practice.available) {
      const unavailable = document.createElement('p');
      unavailable.className = 'text-xs text-slate-400';
      unavailable.textContent = practice.unavailableReason;
      panel.append(unavailable);
      return;
    }
    const form = document.createElement('form');
    form.className = 'space-y-4';
    for (const question of practice.questions) {
      const wrapper = document.createElement('label');
      wrapper.className = 'block space-y-2';
      const prompt = document.createElement('span');
      prompt.className = 'block text-sm text-slate-200';
      prompt.textContent = `${question.prompt} (${question.maxScore} marks)`;
      const answer = document.createElement('textarea');
      answer.name = question.id;
      answer.rows = 3;
      answer.required = true;
      answer.maxLength = 20000;
      answer.className = 'w-full p-3 rounded-xl bg-[#060913] border border-[#1E293B] text-sm text-slate-200 focus:outline-none focus:border-blue-500';
      wrapper.append(prompt, answer);
      form.append(wrapper);
    }
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.disabled = true;
    submit.className = 'px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white';
    submit.textContent = 'Submit for AI evaluation';
    const consentLabel = document.createElement('label');
    consentLabel.className = 'flex items-start gap-2 text-xs text-slate-400';
    const consent = document.createElement('input');
    consent.type = 'checkbox';
    consent.required = true;
    consent.className = 'mt-0.5';
    const disclosure = document.createElement('span');
    disclosure.textContent = 'I understand that this sends the course and lesson titles, practice questions, and my answers to the configured external AI provider for evaluation. I will not include sensitive personal information.';
    consentLabel.append(consent, disclosure);
    consent.addEventListener('change', () => {
      submit.disabled = !consent.checked;
    });
    form.append(consentLabel, submit);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!consent.checked) return;
      submit.disabled = true;
      const answers = Object.fromEntries(new FormData(form).entries());
      try {
        const result = await api('/api/practice/submit', {
          method: 'POST',
          body: JSON.stringify({ lessonId: lesson.id, answers, aiConsent: true })
        });
        await renderEvaluation(result, panel, consent);
        await refreshAnalytics();
      } catch (error) {
        showToast(error.message);
      } finally {
        submit.disabled = !consent.checked;
      }
    });
    panel.append(form);
    const submissions = await api('/api/practice/submissions');
    for (const submission of submissions.submissions.filter(item => item.lessonId === lesson.id)) {
      await renderEvaluation({
        submissionId: submission._id,
        status: submission.evaluationStatus,
        report: submission.evaluationReport,
        message: submission.evaluationError || ''
      }, panel, consent);
    }
  } catch (error) {
    panel.textContent = error.message;
  }
}

async function renderEvaluation(result, container, aiConsent) {
  const report = result.report;
  const wrapper = document.createElement('div');
  wrapper.className = 'mt-4 p-4 rounded-xl bg-[#060913] border border-[#1E293B] space-y-2';
  const heading = document.createElement('h4');
  heading.className = 'text-sm font-bold text-white';
  heading.textContent = result.status === 'complete' && report
    ? `Evaluation: ${report.totalScore}/${report.maxScore}`
    : `Evaluation ${result.status}`;
  wrapper.append(heading);
  if (report) {
    const overview = document.createElement('p');
    overview.className = 'text-xs text-slate-300';
    overview.textContent = report.overallPerformance || '';
    wrapper.append(overview);
    for (const item of report.questionResults || []) {
      const detail = document.createElement('p');
      detail.className = 'text-xs text-slate-400';
      detail.textContent = `${item.questionId}: ${item.score} marks — ${item.explanation}`;
      wrapper.append(detail);
    }
    for (const recommendation of report.learningRecommendations || []) {
      const suggestion = document.createElement('p');
      suggestion.className = 'text-xs text-blue-300';
      suggestion.textContent = recommendation;
      wrapper.append(suggestion);
    }
  } else {
    const pending = document.createElement('p');
    pending.className = 'text-xs text-slate-400';
    pending.textContent = result.message || 'Evaluation is not available yet.';
    wrapper.append(pending);
    if (result.submissionId) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'text-xs text-blue-400 hover:text-blue-300';
      retry.textContent = 'Retry evaluation';
      retry.disabled = !aiConsent?.checked;
      aiConsent?.addEventListener('change', () => {
        retry.disabled = !aiConsent.checked;
      });
      retry.addEventListener('click', async () => {
        if (!aiConsent?.checked) return;
        retry.disabled = true;
        try {
          const retried = await api(`/api/practice/submissions/${encodeURIComponent(result.submissionId)}/evaluate`, {
            method: 'POST',
            body: JSON.stringify({ aiConsent: true })
          });
          await renderEvaluation(retried, container, aiConsent);
        } catch (error) {
          showToast(error.message);
          retry.disabled = !aiConsent?.checked;
        }
      });
      wrapper.append(retry);
    }
  }
  container.append(wrapper);
}

function renderActivities() {
  const bookmarks = byId('bookmarks-list');
  const notes = byId('saved-notes-list');
  bookmarks.replaceChildren();
  notes.replaceChildren();
  const saved = state.activities.filter(item => item.type === 'bookmark');
  const savedNotes = state.activities.filter(item => item.type === 'note');
  const favourited = state.activities.some(item => item.type === 'favorite');
  byId('favourite-text').textContent = favourited ? 'Favourited' : 'Add to Favourites';
  byId('bookmark-count-badge').textContent = String(saved.length);
  byId('notes-count-badge').textContent = String(savedNotes.length);

  if (!saved.length) bookmarks.textContent = 'No bookmarked lessons yet.';
  for (const item of saved) {
    const lesson = lessonById(item.lessonId);
    if (!lesson) continue;
    const row = document.createElement('div');
    row.className = 'p-3.5 rounded-xl bg-[#0B101E] border border-[#1E293B] flex items-center justify-between gap-3 theme-card';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-200 truncate theme-text-primary';
    title.textContent = lesson.title;
    const open = document.createElement('button');
    open.className = 'px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-[11px] font-semibold text-white';
    open.textContent = 'Open';
    open.addEventListener('click', () => selectLesson(lesson.id));
    row.append(title, open);
    bookmarks.append(row);
  }

  if (!savedNotes.length) notes.textContent = 'No notes saved yet.';
  for (const note of savedNotes) {
    const lesson = lessonById(note.lessonId);
    const card = document.createElement('div');
    card.className = 'p-4 rounded-xl bg-[#0B101E] border border-[#1E293B] space-y-2 theme-card';
    const heading = document.createElement('div');
    heading.className = 'flex items-center justify-between gap-2';
    const title = document.createElement('span');
    title.className = 'text-xs font-semibold text-slate-300 theme-text-primary';
    title.textContent = `${lesson?.title || 'Lesson'} · ${formatTime(note.timestampSeconds || 0)}`;
    const remove = document.createElement('button');
    remove.className = 'text-slate-500 hover:text-rose-400';
    remove.textContent = 'Delete';
    remove.addEventListener('click', async () => {
      try {
        await api(`/api/learning/notes/${encodeURIComponent(note._id)}`, { method: 'DELETE' });
        await loadActivities();
      } catch (error) { showToast(error.message); }
    });
    heading.append(title, remove);
    const text = document.createElement('p');
    text.className = 'text-xs sm:text-sm text-slate-300 leading-relaxed theme-text-secondary';
    text.textContent = note.text;
    card.append(heading, text);
    notes.append(card);
  }
  updateBookmarkButton();
}

async function loadActivities() {
  const data = await api('/api/learning/activity');
  state.activities = data.activities;
  renderActivities();
}

async function loadLessonResources(lesson) {
  const lessonResources = lesson.resources || [];
  const resources = [
    ...lessonResources,
    ...state.resources.filter(resource => resource.moduleId === lesson.moduleId || !resource.moduleId)
  ];
  const isComplete = lesson.progress?.completed === true;
  renderResources(resources.filter(resource => resource.type !== 'pdf' || isComplete));
  const pdfPill = byId('about-pdf-pill');
  const pdf = lessonResources.find(resource => resource.type === 'pdf');
  pdfPill.disabled = !pdf || !isComplete;
  byId('about-pdf-name').textContent = pdf
    ? (isComplete ? pdf.filename : 'Complete this lesson to unlock its PDF')
    : 'No practice PDF available';
  pdfPill.onclick = () => {
    if (pdf && isComplete) window.open(`/api/courses/my-course/resources/${encodeURIComponent(pdf.id)}`, '_blank', 'noopener');
  };
}

async function selectLesson(lessonId, requestPlayback = true) {
  const lesson = lessonById(lessonId);
  if (!lesson) return;
  const priorSessionId = state.playerSessionId;
  if (priorSessionId) {
    await api('/api/learning/video/stop', {
      method: 'POST',
      body: JSON.stringify({ sessionId: priorSessionId })
    }).catch(() => {});
  }
  state.activeLesson = lesson;
  state.pendingResumeLessonId = lesson.id;
  if (player) {
    player.pause?.();
    player.removeAttribute('playback-id');
    player.tokens = {};
  }
  state.playerSessionId = null;
  if (state.progressTimer) clearInterval(state.progressTimer);
  if (state.playbackPoll) clearTimeout(state.playbackPoll);
  state.playbackPoll = null;
  byId('lesson-badge').textContent = lesson.moduleTitle;
  byId('top-lesson-title').textContent = lesson.title;
  byId('about-lesson-heading').textContent = lesson.title;
  byId('about-lesson-desc').textContent = lesson.description || 'No lesson description provided.';
  byId('video-progress-fill').style.width = '0%';
  byId('video-timestamp').textContent = '00:00 / 00:00';
  byId('about-current-time').textContent = '00:00';
  byId('about-total-time').textContent = '00:00';
  byId('note-current-timestamp').textContent = '00:00';
  updateCompletionButton();
  updateBookmarkButton();
  byId('slide-status-pill').textContent = 'Paused';
  byId('video-empty-state').classList.remove('hidden');
  renderSyllabus(byId('syllabus-filter-input').value);
  await loadLessonResources(lesson);
  await renderPractice(lesson);

  if (!requestPlayback) {
    setPlayerMessage(lesson.progress?.completed
      ? 'This lesson is complete. Select it to re-watch the video or review its practice materials.'
      : 'Select an eligible lesson to request authorized playback.');
    return;
  }
  if (!lessonIsUnlocked(lesson)) {
    setPlayerMessage('Complete the earlier lessons to unlock this video.');
    return;
  }
  const startPlayback = async () => {
    const playback = await api('/api/learning/video/start', {
      method: 'POST',
      body: JSON.stringify({ lessonId })
    });
    if (state.activeLesson?.id !== lessonId) {
      if (playback.sessionId) {
        await api('/api/learning/video/stop', {
          method: 'POST',
          body: JSON.stringify({ sessionId: playback.sessionId })
        }).catch(() => {});
      }
      return;
    }
    if (playback.preparing) {
      setPlayerMessage(playback.message || 'Your lesson video is being prepared. This may take a few minutes.');
      byId('slide-status-pill').textContent = playback.status === 'uploading' ? 'Preparing' : 'Unavailable';
      if (playback.status === 'uploading') {
        state.playbackPoll = window.setTimeout(() => {
          startPlayback().catch(handlePlaybackError);
        }, 5000);
      }
      return;
    }
    state.playerSessionId = playback.sessionId;
    player.playbackId = playback.playback.playbackId;
    player.setAttribute('playback-id', playback.playback.playbackId);
    player.tokens = playback.playback.playbackToken
      ? { playback: playback.playback.playbackToken }
      : {};
    byId('video-empty-state').classList.add('hidden');
    byId('slide-status-pill').textContent = 'Ready';
    player.addEventListener('play', () => { byId('slide-status-pill').textContent = 'Playing'; }, { once: true });
    state.progressTimer = window.setInterval(sendPlaybackProgress, 10000);
  };
  const handlePlaybackError = error => {
    setPlayerMessage(error.message);
    if (error.status === 429) showToast("You have completed today's 3 lessons. The next 3 videos will unlock tomorrow.");
    else showToast(error.message);
  };
  startPlayback().catch(handlePlaybackError);
}

async function sendPlaybackProgress() {
  if (!state.playerSessionId || !player || player.paused || !Number.isFinite(player.duration)) return;
  try {
    await api('/api/learning/video/progress', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.playerSessionId,
        currentTime: Number(player.currentTime),
        duration: Number(player.duration),
        playing: true
      })
    });
  } catch (error) {
    showToast(error.message);
  }
}

async function completeCurrentVideo() {
  if (!state.playerSessionId) return;
  if (state.progressTimer) clearInterval(state.progressTimer);
  try {
    await api('/api/learning/video/complete', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.playerSessionId,
        duration: Number(player.duration),
        ended: true
      })
    });
    const lesson = lessonById(state.activeLesson.id);
    lesson.progress = { ...lesson.progress, completed: true, lastPositionSeconds: Number(player.duration) };
    state.playerSessionId = null;
    updateCompletionButton();
    renderSyllabus(byId('syllabus-filter-input').value);
    await Promise.all([refreshAnalytics(), loadActivities(), renderPractice(lesson), loadNextVideos()]);
    await loadLessonResources(lesson);
    showToast(`Completed: ${lesson.title}`, 'success');
  } catch (error) {
    if (error.status === 429) {
      state.playerSessionId = null;
      player.pause?.();
      player.currentTime = 0;
      player.removeAttribute('playback-id');
      setPlayerMessage("You have completed today's 3 lessons. The next 3 videos will unlock tomorrow.");
      await loadNextVideos().catch(() => {});
    }
    showToast(error.message);
  }
}

async function loadNextVideos() {
  const queue = await api('/api/learning/next-videos');
  const container = byId('video-queue');
  if (!container) return;
  container.replaceChildren();
  const title = document.createElement('p');
  title.className = 'text-[11px] font-bold tracking-wider text-slate-400 uppercase';
  title.textContent = `Next lessons · ${queue.daily.remaining}/${queue.daily.limit} videos remaining today`;
  container.append(title);
  for (const item of queue.videos) {
    const row = document.createElement('p');
    row.className = 'text-xs text-slate-300 truncate';
    const status = item.muxStatus === 'uploading' ? ' · preparing video' :
      item.muxStatus === 'error' ? ' · video preparation failed' : '';
    row.textContent = `${item.eligible ? '▶' : '•'} ${cleanLessonTitle(item.title)}${item.reason === 'prerequisite' ? ' · locked' : ''}${status}`;
    container.append(row);
  }
  if (queue.daily.completed >= queue.daily.limit) {
    const limit = document.createElement('p');
    limit.className = 'text-xs text-amber-300';
    limit.textContent = "You have completed today's 3 lessons. The next 3 videos will unlock tomorrow.";
    container.append(limit);
  } else if (queue.daily.remaining === 0) {
    const limit = document.createElement('p');
    limit.className = 'text-xs text-amber-300';
    limit.textContent = 'Your daily lesson slots are currently in use. Try again after an active video session ends.';
    container.append(limit);
  }
}

async function refreshAnalytics() {
  const [analytics, progress] = await Promise.all([
    api('/api/analytics/student'),
    api('/api/learning/progress')
  ]);
  state.analytics = analytics;
  byId('course-title').textContent = analytics.course.courseName;
  byId('rating-course-name').textContent = analytics.course.courseName;
  byId('student-name').textContent = state.student.fullName;
  byId('student-initial').textContent = state.student.fullName.trim().charAt(0).toUpperCase();
  byId('stat-total-lessons').textContent = String(analytics.totalLessons);
  byId('stat-completed-lessons').textContent = String(analytics.completedLessons);
  byId('stat-progress-percent').textContent = `${analytics.progressPercent}%`;
  byId('syllabus-progress-bar').style.width = `${analytics.progressPercent}%`;
  byId('syllabus-progress-text').textContent = `${analytics.progressPercent}%`;
  byId('modal-completion-rate').textContent = `${analytics.progressPercent}%`;
  byId('modal-average-score').textContent = analytics.averageEvaluationScore === null ? '—' : `${analytics.averageEvaluationScore}%`;
  byId('modal-watch-time').textContent = `${Math.round(analytics.learningTimeSeconds / 60)} min`;
  byId('modal-daily-remaining').textContent = `${analytics.dailyVideosRemaining}/${analytics.dailyLimit}`;
  byId('modal-practice-submissions').textContent = String(analytics.practiceSubmissions);
  byId('modal-pending-exercises').textContent = String(analytics.pendingExercises);
  byId('analytics-subtitle').textContent = `${analytics.course.courseName} · Student: ${state.student.fullName}`;
  const dailyButton = byId('daily-limit-indicator');
  dailyButton.title = `${analytics.dailyVideosCompleted}/${analytics.dailyLimit} videos completed today · ${analytics.dailyVideosRemaining} remaining`;
  byId('daily-limit-dot').classList.toggle('bg-rose-500', analytics.dailyVideosRemaining === 0);
  byId('daily-limit-dot').classList.toggle('bg-blue-500', analytics.dailyVideosRemaining > 0);
  const lessonProgress = new Map(progress.lessons.map(item => [item.lessonId, item]));
  for (const lesson of state.lessons) {
    lesson.progress = lessonProgress.get(lesson.id) || { completed: false, lastPositionSeconds: 0, watchedSeconds: 0 };
  }
  renderSyllabus(byId('syllabus-filter-input').value);
  const stats = byId('modal-module-stats');
  stats.replaceChildren();
  for (const module of analytics.moduleProgress) {
    const row = document.createElement('div');
    row.className = 'space-y-1';
    const label = document.createElement('div');
    label.className = 'flex justify-between text-xs';
    const name = document.createElement('span');
    name.className = 'text-slate-300 font-medium';
    name.textContent = module.title;
    const count = document.createElement('span');
    count.className = 'text-slate-400 font-mono';
    count.textContent = `${module.completed}/${module.total}`;
    label.append(name, count);
    const bar = document.createElement('div');
    bar.className = 'w-full h-1.5 bg-[#060913] rounded-full overflow-hidden';
    const fill = document.createElement('div');
    fill.className = 'h-full bg-blue-500 rounded-full';
    fill.style.width = `${module.total ? module.completed / module.total * 100 : 0}%`;
    bar.append(fill);
    row.append(label, bar);
    stats.append(row);
  }
  const recent = byId('recent-activity-list');
  recent.replaceChildren();
  for (const activity of analytics.recentActivity) {
    const row = document.createElement('p');
    row.className = 'flex justify-between gap-3';
    const label = document.createElement('span');
    label.textContent = activity.type.replaceAll('_', ' ');
    const date = document.createElement('time');
    date.className = 'text-slate-500 shrink-0';
    date.dateTime = activity.createdAt;
    date.textContent = activity.createdAt
      ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(activity.createdAt))
      : '';
    row.append(label, date);
    recent.append(row);
  }
  await loadNextVideos();
}

function togglePlayPause() {
  if (!state.playerSessionId) {
    showToast('Select an eligible lesson to request playback.');
    return;
  }
  if (player.paused) player.play().catch(error => showToast(error.message));
  else player.pause();
}

function scrubVideo(event) {
  if (!Number.isFinite(player.duration) || !player.duration) return;
  const rect = byId('video-scrubber').getBoundingClientRect();
  player.currentTime = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * player.duration;
  updateTimeline();
}

function cyclePlaybackSpeed() {
  const rates = [1, 1.25, 1.5, 2];
  const index = rates.indexOf(state.speed);
  state.speed = rates[(index + 1) % rates.length];
  player.playbackRate = state.speed;
  byId('speed-btn').textContent = `${state.speed}x`;
}

function toggleMute() {
  player.muted = !player.muted;
  byId('volume-icon').setAttribute('data-lucide', player.muted ? 'volume-x' : 'volume-2');
  if (window.lucide) window.lucide.createIcons();
}

function changeVolume(value) {
  player.volume = Math.max(0, Math.min(1, Number(value) / 100));
  player.muted = player.volume === 0;
}

function toggleFullscreen() {
  const stage = byId('video-stage');
  if (!document.fullscreenElement) stage.requestFullscreen?.().catch(() => showToast('Fullscreen is not supported by this browser.'));
  else document.exitFullscreen?.();
}

function switchTab(tabName) {
  for (const tab of ['about', 'resources', 'bookmarks', 'notes']) {
    const button = byId(`tab-btn-${tab}`);
    const content = byId(`tab-content-${tab}`);
    const selected = tab === tabName;
    button.classList.toggle('border-blue-500', selected);
    button.classList.toggle('text-blue-400', selected);
    button.classList.toggle('border-transparent', !selected);
    button.classList.toggle('text-slate-400', !selected);
    content.classList.toggle('hidden', !selected);
  }
}

function toggleSyllabusSearch() {
  const box = byId('syllabus-search-box');
  box.classList.toggle('hidden');
  if (!box.classList.contains('hidden')) byId('syllabus-filter-input').focus();
}

function filterSyllabus(value) { renderSyllabus(value); }

function openAnalyticsModal() {
  byId('analytics-modal').classList.remove('hidden');
  byId('analytics-modal').classList.add('flex');
}
function closeAnalyticsModal() {
  byId('analytics-modal').classList.add('hidden');
  byId('analytics-modal').classList.remove('flex');
}
function openRatingModal() {
  state.rating = 0;
  byId('rating-modal').classList.remove('hidden');
  byId('rating-modal').classList.add('flex');
}
function closeRatingModal() {
  byId('rating-modal').classList.add('hidden');
  byId('rating-modal').classList.remove('flex');
}
function selectStar(count) {
  state.rating = count;
  document.querySelectorAll('.star-btn').forEach((button, index) => {
    button.classList.toggle('text-amber-400', index < count);
    button.classList.toggle('text-slate-600', index >= count);
  });
}
async function submitRating() {
  if (!state.rating) return showToast('Select a rating before submitting.');
  try {
    await api('/api/learning/rating', { method: 'POST', body: JSON.stringify({ rating: state.rating }) });
    closeRatingModal();
    showToast('Course rating saved.', 'success');
  } catch (error) { showToast(error.message); }
}

async function toggleFavourite() {
  try {
    const result = await api('/api/learning/favourite', { method: 'PUT' });
    byId('favourite-text').textContent = result.favourited ? 'Favourited' : 'Add to Favourites';
    showToast(result.favourited ? 'Course saved to favourites.' : 'Course removed from favourites.', 'success');
  } catch (error) { showToast(error.message); }
}

async function toggleLessonBookmark() {
  if (!state.activeLesson) return;
  try {
    await api(`/api/learning/bookmarks/${encodeURIComponent(state.activeLesson.id)}`, { method: 'PUT' });
    await loadActivities();
  } catch (error) { showToast(error.message); }
}

async function saveTimestampNote() {
  if (!state.activeLesson) return showToast('Select a lesson before adding a note.');
  const input = byId('note-input');
  if (!input.value.trim()) return showToast('Please write a note before saving.');
  try {
    await api('/api/learning/notes', {
      method: 'POST',
      body: JSON.stringify({
        lessonId: state.activeLesson.id,
        text: input.value.trim(),
        timestampSeconds: currentTimeStamp()
      })
    });
    input.value = '';
    await loadActivities();
    showToast('Timestamped note saved.', 'success');
  } catch (error) { showToast(error.message); }
}

function downloadResource() {
  const pdf = [...(state.activeLesson?.resources || []), ...state.resources]
    .find(resource => resource.type === 'pdf');
  if (!pdf || !state.activeLesson?.progress?.completed) return showToast('Practice PDFs are available after lesson completion.');
  window.open(`/api/courses/my-course/resources/${encodeURIComponent(pdf.id)}`, '_blank', 'noopener');
}

function toggleTheme() {
  const body = byId('app-body');
  const label = byId('theme-label');
  const icon = byId('theme-icon');
  const light = body.classList.contains('bg-[#060913]');
  body.className = light
    ? 'bg-slate-50 text-slate-900 font-sans antialiased selection:bg-blue-500/20 transition-colors duration-200'
    : 'bg-[#060913] text-slate-100 font-sans antialiased selection:bg-blue-500/30 selection:text-blue-200 transition-colors duration-200';
  label.textContent = light ? 'DARK' : 'LIGHT';
  icon.setAttribute('data-lucide', light ? 'moon' : 'sun');
  document.querySelectorAll('.theme-bg').forEach(element => element.style.backgroundColor = light ? '#F8FAFC' : '#060913');
  document.querySelectorAll('.theme-card').forEach(element => element.style.backgroundColor = light ? '#FFFFFF' : '#0B101E');
  document.querySelectorAll('.theme-text-primary').forEach(element => element.style.color = light ? '#0F172A' : '#F8FAFC');
  document.querySelectorAll('.theme-text-secondary').forEach(element => element.style.color = light ? '#334155' : '#CBD5E1');
  if (window.lucide) window.lucide.createIcons();
}

async function initializePortal() {
  try {
    const { student } = await api('/api/auth/me');
    state.student = student;
    const data = await api('/api/courses/my-course/content');
    state.course = data.course;
    state.modules = data.modules;
    state.lessons = data.lessons;
    for (const lesson of state.lessons) lesson.title = cleanLessonTitle(lesson.title || lesson.filename);
    state.resources = data.resources;
    byId('course-title').textContent = data.course.courseName;
    byId('rating-course-name').textContent = data.course.courseName;
    if (!data.available) {
      setPlayerMessage('Course materials are pending. The configured course localPath does not currently exist.');
    }
    renderSyllabus();
    await Promise.all([refreshAnalytics(), loadActivities(), loadNextVideos()]);
    if (state.lessons.length) {
      const firstEligibleLesson = state.lessons.find(lesson =>
        !lesson.progress?.completed && lessonIsUnlocked(lesson)
      );
      await selectLesson(firstEligibleLesson?.id || state.lessons[0].id, Boolean(firstEligibleLesson));
    }
    else {
      byId('stat-total-lessons').textContent = '0';
      byId('stat-completed-lessons').textContent = '0';
      byId('stat-progress-percent').textContent = '0%';
      renderResources(data.resources);
    }
    byId('global-search').addEventListener('input', event => {
      byId('syllabus-filter-input').value = event.target.value;
      renderSyllabus(event.target.value);
    });
    byId('logout-button')?.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      location.assign('/');
    });
    byId('account-button')?.addEventListener('click', async () => {
      try {
        const profile = await api('/api/auth/me');
        const proofLink = byId('payment-proof-link');
        proofLink.classList.toggle('hidden', !profile.student.paymentProofUrl);
        if (profile.student.paymentProofUrl) proofLink.href = profile.student.paymentProofUrl;
        byId('account-dialog').showModal();
      } catch (error) {
        showToast(error.message);
      }
    });
    byId('close-account-dialog')?.addEventListener('click', () => byId('account-dialog').close());
    byId('change-password-form')?.addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        await api('/api/auth/password', {
          method: 'POST',
          body: JSON.stringify({
            currentPassword: byId('current-password').value,
            newPassword: byId('new-password').value
          })
        });
        form.reset();
        byId('account-dialog').close();
        showToast('Password updated.', 'success');
      } catch (error) {
        showToast(error.message);
      }
    });
    if (window.lucide) window.lucide.createIcons();
    document.documentElement.classList.add('portal-ready');
  } catch (error) {
    if (error.status === 401) return location.replace('/');
    showToast(error.message);
    setPlayerMessage(error.message);
    document.documentElement.classList.add('portal-ready');
  }
}

const clickActions = {
  'toggle-theme': () => toggleTheme(),
  'scroll-to-workspace': () => byId('main-workspace').scrollIntoView({ behavior: 'smooth' }),
  'show-daily-limit': () => showToast('Daily viewing allowance is enforced by your account.'),
  'go-home': () => location.assign('/'),
  'open-rating': () => openRatingModal(),
  'toggle-favourite': () => toggleFavourite(),
  'toggle-bookmark': () => toggleLessonBookmark(),
  'show-video-quality': () => showToast('Video Quality: 1080p HD Auto • Subtitles: English'),
  'scrub-video': (target, event) => scrubVideo(event),
  'toggle-play-pause': () => togglePlayPause(),
  'toggle-mute': () => toggleMute(),
  'cycle-playback-speed': () => cyclePlaybackSpeed(),
  'toggle-fullscreen': () => toggleFullscreen(),
  'show-playback-help': () => showToast('Playback requires an available Mux mapping and configured playback signing keys.'),
  'switch-tab': target => switchTab(target.dataset.tab),
  'download-resource': () => downloadResource(),
  'save-timestamp-note': () => saveTimestampNote(),
  'toggle-syllabus-search': () => toggleSyllabusSearch(),
  'open-analytics': () => openAnalyticsModal(),
  'close-analytics': () => closeAnalyticsModal(),
  'close-rating': () => closeRatingModal(),
  'select-star': target => selectStar(Number(target.dataset.rating)),
  'submit-rating': () => submitRating()
};

document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
  if (!target || !Object.hasOwn(clickActions, target.dataset.action)) return;
  const action = clickActions[target.dataset.action];
  if (action) action(target, event);
});

document.addEventListener('input', event => {
  const target = event.target;
  if (target.dataset.inputAction === 'change-volume') changeVolume(target.value);
  if (target.dataset.inputAction === 'filter-syllabus') filterSyllabus(target.value);
});

player.addEventListener('timeupdate', updateTimeline);
player.addEventListener('play', () => {
  byId('slide-status-pill').textContent = 'Playing';
  byId('control-play-icon').setAttribute('data-lucide', 'pause');
  if (window.lucide) window.lucide.createIcons();
});
player.addEventListener('pause', () => {
  byId('slide-status-pill').textContent = 'Paused';
  byId('control-play-icon').setAttribute('data-lucide', 'play');
  if (window.lucide) window.lucide.createIcons();
});
player.addEventListener('ended', completeCurrentVideo);
player.addEventListener('loadedmetadata', () => {
  if (state.activeLesson?.id === state.pendingResumeLessonId && !state.activeLesson.progress?.completed) {
    player.currentTime = Math.max(0, Number(state.activeLesson.progress?.lastPositionSeconds) || 0);
    state.pendingResumeLessonId = null;
  }
  updateTimeline();
});
player.controls = false;
document.addEventListener('DOMContentLoaded', initializePortal);
