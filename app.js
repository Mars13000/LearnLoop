const DB_NAME = "karteikarten-trainer";
const DB_VERSION = 1;
const STORE_NAME = "state";
const STATE_KEY = "main";
const DEFAULT_INTERVALS = [1, 2, 4, 7, 14, 30, 60, 120];
const PHASE_ONE_QUIZ_ID = "phase-1";
const PROBLEM_QUIZ_ID = "problem-cards";
const DAY_MS = 24 * 60 * 60 * 1000;
const LEARNED_PHASE = 5;
const PROBLEM_CARD_DAYS = 90;
const PROBLEM_CARD_LIMIT = 10;

const app = document.querySelector("#app");
const dialog = document.querySelector("#editor-dialog");
const editorForm = document.querySelector("#editor-form");
const editorTitle = document.querySelector("#editor-title");
const editorFields = document.querySelector("#editor-fields");
const editorError = document.querySelector("#editor-error");
const toast = document.querySelector("#toast");
const chartTip = document.querySelector("#chart-tip");
const backupInput = document.querySelector("#backup-file");
const csvInput = document.querySelector("#csv-file");

let database;
let data;
let page = "study";
let selectedSubjectId = null;
let selectedLabelId = "";
let selectedTopicId = "";
let selectedCardIds = new Set();
let currentStudy = null;
let failedStudyOrder = [];
let answerRevealed = false;
let typedComparison = null;
let typedAnswer = "";
let activeCustomQuizId = null;
let customAnswerRevealed = false;
let customTypedComparison = null;
let customTypedAnswer = "";
let currentCustomStudy = null;
let openTopicIds = new Set();
let analysisSubjectId = "";
let pendingInstallPrompt = null;
let toastTimeout;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function readStoredData() {
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE_NAME, "readonly")
      .objectStore(STORE_NAME).get(STATE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function saveData() {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(data, STATE_KEY);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function createId() {
  return crypto.randomUUID();
}

function emptyData() {
  return { version: 1, subjects: [], labels: [], customQuizzes: [], reviewLog: [] };
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatCardText(value = "") {
  return escapeHtml(value)
    .replace(/\*\*\*([^*]+?)\*\*\*/gs, "<strong><em>$1</em></strong>")
    .replace(/___([^_]+?)___/gs, "<strong><em>$1</em></strong>")
    .replace(/\*\*([^*]+?)\*\*/gs, "<strong>$1</strong>")
    .replace(/__([^_]+?)__/gs, "<strong>$1</strong>")
    .replace(/\*([^*\n]+?)\*/g, "<em>$1</em>")
    .replace(/(^|[^A-Za-z0-9])_([^_\n]+?)_(?![A-Za-z0-9])/g, "$1<em>$2</em>");
}

function cardTextSizeClass(value = "") {
  const length = String(value).length;
  if (length > 240) return " card-text-long";
  if (length > 100) return " card-text-medium";
  return "";
}

// Calendar days as UTC day numbers, so daylight saving changes do not shift the count.
function dayNumber(value) {
  const date = new Date(value);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function formatDay(day, options) {
  return new Date(day * DAY_MS).toLocaleDateString("de-DE", { ...options, timeZone: "UTC" });
}

function formatDueDate(dueAt) {
  const now = Date.now();
  if (dueAt <= now) return "jetzt fällig";
  const due = new Date(dueAt);
  const days = dayNumber(due) - dayNumber(now);
  const time = due.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return `heute, ${time} Uhr`;
  if (days === 1) return `morgen, ${time} Uhr`;
  const date = due.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  return `in ${days} Tagen (${date})`;
}

function allCards() {
  return data.subjects.flatMap((subject) =>
    subject.topics.flatMap((topic) =>
      topic.cards.map((card) => ({ subject, topic, card }))
    )
  );
}

function selectedSubject() {
  return data.subjects.find((subject) => subject.id === selectedSubjectId) || data.subjects[0] || null;
}

function subjectOptions(value = "") {
  return data.subjects.map((subject) =>
    `<option value="${escapeHtml(subject.id)}" ${subject.id === value ? "selected" : ""}>${escapeHtml(subject.name)}</option>`
  ).join("");
}

function setPage(nextPage) {
  page = nextPage;
  document.querySelectorAll(".nav-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.page === page);
  });
  render();
}

function render() {
  hideChartTip();
  if (page === "cards") app.innerHTML = renderCardsPage();
  else if (page === "analysis") app.innerHTML = renderAnalysisPage();
  else if (page === "settings") app.innerHTML = renderSettingsPage();
  else app.innerHTML = renderStudyPage();
}

function dueCards() {
  const now = Date.now();
  const due = [];
  for (const { subject, topic, card } of allCards()) {
    if (selectedLabelId && !(card.labels || []).includes(selectedLabelId)) continue;
    if (selectedTopicId && topic.id !== selectedTopicId) continue;
    if (card.dueAt <= now) due.push({ subject, topic, card, direction: "forward", dueAt: card.dueAt });
    if (card.reverse && card.reverseDueAt <= now) {
      due.push({ subject, topic, card, direction: "reverse", dueAt: card.reverseDueAt });
    }
  }
  const failedOrder = new Map(failedStudyOrder.map((key, index) => [key, index]));
  return due.sort((left, right) => {
    const leftOrder = failedOrder.get(`${left.card.id}:${left.direction}`);
    const rightOrder = failedOrder.get(`${right.card.id}:${right.direction}`);
    if (leftOrder !== undefined || rightOrder !== undefined) {
      if (leftOrder === undefined) return -1;
      if (rightOrder === undefined) return 1;
      return leftOrder - rightOrder;
    }
    return left.dueAt - right.dueAt;
  });
}

function customQuizTopicOptions(subjectId, selectedTopicId = "") {
  const subject = data.subjects.find((item) => item.id === subjectId);
  if (!subject) return '<option value="">Alle Themen</option>';
  return `<option value="">Alle Themen</option>${subject.topics.map((topic) =>
    `<option value="${escapeHtml(topic.id)}" ${topic.id === selectedTopicId ? "selected" : ""}>${escapeHtml(topic.name)}</option>`
  ).join("")}`;
}

function customQuizMatches(cardInfo, quiz) {
  return (!quiz.subjectId || cardInfo.subject.id === quiz.subjectId) &&
    (!quiz.topicId || cardInfo.topic.id === quiz.topicId) &&
    (!quiz.labelId || (cardInfo.card.labels || []).includes(quiz.labelId));
}

function activeCustomQuiz() {
  return data.customQuizzes.find((quiz) => quiz.id === activeCustomQuizId) || null;
}

function customQuizCards() {
  const quiz = activeCustomQuiz();
  if (!quiz) return [];
  const cardsById = new Map(allCards().map((cardInfo) => [cardInfo.card.id, cardInfo]));
  return quiz.cardIds.map((cardId) => cardsById.get(cardId)).filter(Boolean);
}

function renderCustomQuizSection() {
  const phaseOneCount = allCards().filter(({ card }) => card.phase === 1).length;
  return `
    <section class="panel custom-quiz-panel">
      <div class="page-heading">
        <div><h2>Individuelle Abfragen</h2></div>
        <div class="custom-quiz-actions">
          <button class="button" data-action="start-phase-one-quiz" ${phaseOneCount ? "" : "disabled"}>Phase 1 abfragen (${phaseOneCount})</button>
          <button class="button button-primary" data-action="create-custom-quiz">Neue Abfrage</button>
        </div>
      </div>
      ${data.customQuizzes.length ? `<div class="custom-quiz-list">${data.customQuizzes.map((quiz) => {
        const remaining = quiz.cardIds.length;
        return `<div class="custom-quiz-row">
          <div><strong>${escapeHtml(quiz.name)}</strong><span>${remaining} ${remaining === 1 ? "Karte" : "Karten"} offen</span></div>
          <div class="custom-quiz-actions">
            <button class="button small-button" data-action="start-custom-quiz" data-quiz-id="${escapeHtml(quiz.id)}">Starten</button>
            <button class="button small-button button-quiet" data-action="delete-custom-quiz" data-quiz-id="${escapeHtml(quiz.id)}">Löschen</button>
          </div>
        </div>`;
      }).join("")}</div>` : ""}
    </section>`;
}

function renderCustomQuizStudy() {
  const quiz = activeCustomQuiz();
  if (!quiz) {
    activeCustomQuizId = null;
    return null;
  }
  let cards = customQuizCards();
  if (!cards.length) {
    data.customQuizzes = data.customQuizzes.filter((item) => item.id !== quiz.id);
    activeCustomQuizId = null;
    saveData();
    return null;
  }

  if (!currentCustomStudy || !quiz.cardIds.includes(currentCustomStudy.card.id)) {
    currentCustomStudy = cards[0];
  }
  const { subject, topic, card } = currentCustomStudy;
  const question = card.question;
  const answer = card.answer;
  const questionImage = card.questionImage;
  const answerImage = card.answerImage;

  return `
    <section class="page-heading">
      <div><h1>${escapeHtml(quiz.name)}</h1><p class="subheading">${quiz.cardIds.length} ${quiz.cardIds.length === 1 ? "Karte" : "Karten"} offen</p></div>
      <div class="custom-quiz-toolbar">
        <button class="button ${quiz.resetWrongToPhaseOne ? "button-primary" : ""}" data-action="toggle-custom-reset">${quiz.resetWrongToPhaseOne ? "✓ " : ""}Falsch: in Phase 1</button>
        <button class="button" data-action="stop-custom-quiz">Abfrage verlassen</button>
      </div>
    </section>
    <article class="study-card">
      <div class="study-meta">
        <span>${escapeHtml(subject.name)} · ${escapeHtml(topic.name)}</span>
        <div class="study-meta-actions">
          <span class="phase-pill">Phase ${card.phase} von 8</span>
          <button class="button small-button" data-action="edit-card" data-card-id="${escapeHtml(card.id)}">Bearbeiten</button>
        </div>
      </div>
      <div class="card-side${cardTextSizeClass(question)}">${formatCardText(question || "")}${questionImage ? `<img class="card-image" src="${questionImage}" alt="Bild auf der Frageseite">` : ""}</div>
      ${(card.labels || []).length ? `<div class="label-list">${card.labels.map((id) => data.labels.find((label) => label.id === id)).filter(Boolean).map((label) => `<span class="label-chip">${escapeHtml(label.name)}</span>`).join("")}</div>` : ""}
      ${customAnswerRevealed ? `
        ${customTypedAnswer.trim() ? `<div class="user-answer"><span>Deine Angabe</span><div>${formatCardText(customTypedAnswer)}</div></div>` : ""}
        <div class="card-side answer-side${cardTextSizeClass(answer)}">${formatCardText(answer || "")}${answerImage ? `<img class="card-image" src="${answerImage}" alt="Bild auf der Antwortseite">` : ""}</div>
        ${customTypedComparison ? `<p class="check-result">${customTypedComparison}</p>` : ""}
        <div class="assessment-actions">
          <button class="button button-danger" data-action="custom-answer-wrong">Nicht gewusst</button>
          <button class="button button-success" data-action="custom-answer-correct">Gewusst</button>
        </div>` : `
        <div class="study-write">
          <label class="field-label" for="custom-typed-answer">Antwort schreiben (optional)</label>
          <textarea id="custom-typed-answer" placeholder="Deine Antwort …"></textarea>
          <div class="study-actions">
            <button class="button" data-action="custom-compare-answer">Antwort abgleichen</button>
            <button class="button button-primary" data-action="custom-reveal-answer">Antwort aufdecken</button>
          </div>
        </div>`}
    </article>`;
}

function renderStudyPage() {
  if (activeCustomQuizId) {
    const customQuizPage = renderCustomQuizStudy();
    if (customQuizPage) return customQuizPage;
  }
  currentCustomStudy = null;
  const due = dueCards();
  const currentIsDue = currentStudy && due.some((item) =>
    item.card.id === currentStudy.card.id && item.direction === currentStudy.direction
  );
  if (!currentIsDue) {
    currentStudy = due[0] || null;
    answerRevealed = false;
    typedComparison = null;
    typedAnswer = "";
  }

  const subjectCount = data.subjects.length;
  if (!currentStudy) {
    return `
      <section class="page-heading">
        <div><h1>Lernen</h1></div>
      </section>
      ${renderCustomQuizSection()}
      ${renderStudyQueueHeading()}
      <section class="empty-state">
        <div class="empty-symbol" aria-hidden="true">✓</div>
        <h2>${subjectCount ? (selectedLabelId || selectedTopicId ? "Keine fälligen Karten mit diesen Filtern" : "Alles für jetzt gelernt") : "Erstelle dein erstes Fach"}</h2>
        <button class="button button-primary" data-page="${subjectCount ? "cards" : "cards"}">
          ${subjectCount ? "Karten verwalten" : "Fach und Karten anlegen"}
        </button>
        ${subjectCount ? "" : '<button class="button" data-action="open-add-subject">Fach hinzufügen</button>'}
      </section>`;
  }

  const { subject, topic, card, direction } = currentStudy;
  const phase = direction === "reverse" ? card.reversePhase : card.phase;
  const question = direction === "reverse" ? card.answer : card.question;
  const answer = direction === "reverse" ? card.question : card.answer;
  const questionImage = direction === "reverse" ? card.answerImage : card.questionImage;
  const answerImage = direction === "reverse" ? card.questionImage : card.answerImage;
  const count = due.length;

  return `
    <section class="page-heading">
      <div><h1>Lernen</h1></div>
    </section>
    ${renderCustomQuizSection()}
    ${renderStudyQueueHeading(`${count} ${count === 1 ? "Karte" : "Karten"} im Abfragestapel`)}
    <article class="study-card">
      <div class="study-meta">
        <span>${escapeHtml(subject.name)} · ${escapeHtml(topic.name)}${direction === "reverse" ? " · umgedreht" : ""}</span>
        <div class="study-meta-actions">
          <span class="phase-pill">Phase ${phase} von 8</span>
          <button class="button small-button" data-action="edit-card" data-card-id="${escapeHtml(card.id)}">Bearbeiten</button>
        </div>
      </div>
      <div class="card-side${cardTextSizeClass(question)}">${formatCardText(question || "")}${questionImage ? `<img class="card-image" src="${questionImage}" alt="Bild auf der Frageseite">` : ""}</div>
      ${(card.labels || []).length ? `<div class="label-list">${card.labels.map((id) => data.labels.find((label) => label.id === id)).filter(Boolean).map((label) => `<span class="label-chip">${escapeHtml(label.name)}</span>`).join("")}</div>` : ""}
      ${answerRevealed ? `
        ${typedAnswer.trim() ? `<div class="user-answer"><span>Deine Angabe</span><div>${formatCardText(typedAnswer)}</div></div>` : ""}
        <div class="card-side answer-side${cardTextSizeClass(answer)}">${formatCardText(answer || "")}${answerImage ? `<img class="card-image" src="${answerImage}" alt="Bild auf der Antwortseite">` : ""}</div>
        ${typedComparison ? `<p class="check-result">${typedComparison}</p>` : ""}
        <div class="assessment-actions">
          <button class="button button-danger" data-action="answer-wrong">Nicht gewusst</button>
          <button class="button button-success" data-action="answer-correct">Gewusst</button>
        </div>` : `
        <div class="study-write">
          <label class="field-label" for="typed-answer">Antwort schreiben (optional)</label>
          <textarea id="typed-answer" placeholder="Deine Antwort …"></textarea>
          <div class="study-actions">
            <button class="button" data-action="compare-answer">Antwort abgleichen</button>
            <button class="button button-primary" data-action="reveal-answer">Antwort aufdecken</button>
          </div>
        </div>`}
    </article>`;
}

function renderStudyQueueHeading(countText = "") {
  const filters = studyFilters();
  if (!countText && !filters) return "";
  return `<div class="study-queue-heading"><span class="muted">${countText}</span>${filters}</div>`;
}

function studyFilters() {
  const topics = allCards().map(({ subject, topic }) => ({ subject, topic }));
  const uniqueTopics = [...new Map(topics.map(({ subject, topic }) =>
    [topic.id, { subject, topic }]
  )).values()];
  if (!data.labels.length && !uniqueTopics.length) return "";
  return `<div class="study-filter-group">
    ${data.labels.length ? `<label class="study-filter">Nach Label
      <select id="study-label">
        <option value="">Alle Labels</option>
        ${data.labels.map((label) => `<option value="${escapeHtml(label.id)}" ${label.id === selectedLabelId ? "selected" : ""}>${escapeHtml(label.name)}</option>`).join("")}
      </select>
    </label>` : ""}
    ${uniqueTopics.length ? `<label class="study-filter">Nach Thema/Kapitel
      <select id="study-topic">
        <option value="">Alle Themen</option>
        ${uniqueTopics.map(({ subject, topic }) => `<option value="${escapeHtml(topic.id)}" ${topic.id === selectedTopicId ? "selected" : ""}>${escapeHtml(subject.name)} · ${escapeHtml(topic.name)}</option>`).join("")}
      </select>
    </label>` : ""}
  </div>`;
}

function renderLabelsSection() {
  return `
    <section class="panel">
      <div class="page-heading">
        <div><h2>Fachübergreifende Labels</h2></div>
        <button class="button button-primary" data-action="open-add-label">Label hinzufügen</button>
      </div>
      ${data.labels.length ? `<div class="label-list">${data.labels.map((label) => `
        <span class="label-chip label-chip-with-delete">${escapeHtml(label.name)}
          <button class="label-delete" type="button" data-action="delete-label" data-label-id="${escapeHtml(label.id)}" aria-label="Label ${escapeHtml(label.name)} löschen" title="Label löschen">×</button>
        </span>`).join("")}</div>` : ""}
    </section>`;
}

function renderCardsPage() {
  const subject = selectedSubject();
  const subjectCardIds = new Set(subject?.topics.flatMap((topic) =>
    topic.cards.map((card) => card.id)
  ) || []);
  const selectedInSubject = [...selectedCardIds].filter((id) => subjectCardIds.has(id));
  const allSubjectCardsSelected = subjectCardIds.size > 0 && selectedInSubject.length === subjectCardIds.size;
  const subjectControls = `
    <div class="subject-toolbar">
      ${subject
        ? `<select id="card-subject" aria-label="Fach auswählen">${subjectOptions(subject.id)}</select>`
        : ""}
      <button class="button" data-action="open-add-subject">Fach hinzufügen</button>
      ${subject ? '<button class="button" data-action="open-add-topic">Thema hinzufügen</button><button class="button button-primary" data-action="open-add-card">Karte hinzufügen</button>' : ""}
    </div>`;
  const topicContent = subject ? subject.topics.map((topic) => {
    const isOpen = openTopicIds.has(topic.id);
    const cardsId = `topic-cards-${topic.id}`;
    return `
    <section class="topic-block">
      <div class="topic-heading">
        <button class="topic-toggle" data-action="toggle-topic" data-topic-id="${escapeHtml(topic.id)}" aria-expanded="${isOpen}" aria-controls="${escapeHtml(cardsId)}">
          <span class="topic-title">${escapeHtml(topic.name)} <span class="muted">(${topic.cards.length})</span></span>
          <span class="topic-chevron" aria-hidden="true"></span>
        </button>
        <div class="inline-actions">
          <button class="button small-button" data-action="open-add-card" data-topic-id="${escapeHtml(topic.id)}">Karte hinzufügen</button>
          <button class="button small-button button-quiet" data-action="delete-topic" data-topic-id="${escapeHtml(topic.id)}">Thema löschen</button>
        </div>
      </div>
      <div id="${escapeHtml(cardsId)}" class="topic-content" ${isOpen ? "" : "hidden"}>
      ${topic.cards.length ? topic.cards.map((card) => `
        <div class="card-row">
          <label class="card-select">
            <input type="checkbox" data-select-card="${escapeHtml(card.id)}" aria-label="Karte auswählen: ${escapeHtml(card.question || "Bildkarte")}" ${selectedCardIds.has(card.id) ? "checked" : ""}>
          </label>
          <div class="card-preview">
            <strong>${formatCardText(card.question || (card.questionImage ? "Bildkarte" : "Ohne Frage"))}</strong>
            <span>Phase ${card.phase}/8 · Nächste Abfrage: ${formatDueDate(card.dueAt)}</span>
            ${card.reverse ? `<span>Umgedreht: Phase ${card.reversePhase}/8 · Nächste Abfrage: ${formatDueDate(card.reverseDueAt)}</span>` : ""}
            ${(card.labels || []).length ? `<div class="label-list">${card.labels.map((id) => data.labels.find((label) => label.id === id)).filter(Boolean).map((label) => `<span class="label-chip">${escapeHtml(label.name)}</span>`).join("")}</div>` : ""}
          </div>
          <div class="card-row-actions">
            <button class="button small-button" data-action="edit-card" data-card-id="${escapeHtml(card.id)}">Bearbeiten</button>
            <button class="button small-button" data-action="move-card-phase" data-card-id="${escapeHtml(card.id)}">Phase ändern</button>
            <button class="button small-button button-quiet" data-action="delete-card" data-card-id="${escapeHtml(card.id)}">Löschen</button>
          </div>
        </div>`).join("") : ""}
        </div>
    </section>`;
  }).join("") : "";

  return `
    <section class="page-heading">
      <div><h1>Karten</h1></div>
    </section>
    ${renderLabelsSection()}
    <section class="panel">
      ${subjectControls}
      ${subject ? `
        <div class="bulk-card-toolbar">
          <span>${selectedInSubject.length} Karten ausgewählt</span>
          <button class="button small-button" data-action="toggle-select-subject-cards" ${subjectCardIds.size ? "" : "disabled"}>
            ${allSubjectCardsSelected ? "Auswahl aufheben" : "Alle Karten dieses Fachs markieren"}
          </button>
          <button class="button small-button" data-action="bulk-move-card-phase" ${selectedInSubject.length ? "" : "disabled"}>Ausgewählte in Phase verschieben</button>
        </div>
        <div class="inline-actions" style="margin-top: 15px">
          <button class="button small-button button-quiet" data-action="rename-subject">Fach umbenennen</button>
          <button class="button small-button button-quiet" data-action="delete-subject">Fach löschen</button>
          <button class="button small-button" data-action="import-csv">CSV/ZIP importieren</button>
        </div>
        ${topicContent}`
        : ""}
    </section>`;
}

function analysisCards() {
  return allCards().filter(({ subject }) => !analysisSubjectId || subject.id === analysisSubjectId);
}

function analysisLog() {
  return data.reviewLog.filter((entry) => !analysisSubjectId || entry.subjectId === analysisSubjectId);
}

function problemCards() {
  const since = Date.now() - PROBLEM_CARD_DAYS * DAY_MS;
  const counts = new Map();
  for (const entry of analysisLog()) {
    if (entry.at < since) continue;
    const count = counts.get(entry.cardId) || { wrong: 0, total: 0 };
    count.total += 1;
    if (!entry.correct) count.wrong += 1;
    counts.set(entry.cardId, count);
  }
  return analysisCards()
    .map((cardInfo) => ({ ...cardInfo, ...counts.get(cardInfo.card.id) }))
    .filter(({ wrong }) => wrong)
    .sort((left, right) => right.wrong - left.wrong || right.wrong / right.total - left.wrong / left.total)
    .slice(0, PROBLEM_CARD_LIMIT);
}

function renderStatTiles(tiles) {
  return `<div class="stat-tiles">${tiles.map(([label, value]) =>
    `<div class="stat-tile"><span>${label}</span><strong>${value}</strong></div>`).join("")}</div>`;
}

function renderColumnChart(items, max) {
  return `<div class="column-chart">${items.map(({ value, text, label, tip, current }) => `
    <div class="column${current ? " column-current" : ""}" data-tip="${escapeHtml(tip)}">
      <div class="column-plot">
        <span class="column-value">${text}</span>
        <div class="column-bar" style="height:${max && value ? Math.max(1.5, value / max * 85) : 0}%"></div>
      </div>
      <span class="column-label">${label}</span>
    </div>`).join("")}</div>`;
}

function renderMeterRow(name, part, total, extraClass = "") {
  const percent = Math.round(part / total * 100);
  return `<div class="meter-row ${extraClass}">
    <span class="meter-name">${escapeHtml(name)}</span>
    <div class="meter-track" aria-hidden="true"><div class="meter-fill" style="width:${percent}%"></div></div>
    <span class="meter-value"><strong>${percent} %</strong> ${part} von ${total}</span>
  </div>`;
}

function renderPhaseChart(cards) {
  const counts = Array(8).fill(0);
  for (const { card } of cards) counts[card.phase - 1] += 1;
  return `<section class="panel">
    <h2>Karten pro Phase</h2>
    ${renderColumnChart(counts.map((count, index) => ({
      value: count, text: count, label: index + 1,
      tip: `Phase ${index + 1}: ${count} ${count === 1 ? "Karte" : "Karten"}`
    })), Math.max(...counts))}
  </section>`;
}

function renderForecast(dueTimes) {
  const today = dayNumber(Date.now());
  const counts = Array(14).fill(0);
  for (const dueAt of dueTimes) {
    const offset = Math.max(0, dayNumber(dueAt) - today);
    if (offset < counts.length) counts[offset] += 1;
  }
  return `<section class="panel">
    <h2>Fällige Abfragen, nächste 14 Tage</h2>
    ${renderColumnChart(counts.map((count, offset) => {
      const day = today + offset;
      const name = offset ? formatDay(day, { weekday: "long" }) : "Heute";
      return {
        value: count, text: count, current: !offset,
        label: `${formatDay(day, { weekday: "short" })}<br>${formatDay(day, { day: "numeric" })}`,
        tip: `${name}, ${formatDay(day, { day: "2-digit", month: "2-digit" })}: ${count} ${count === 1 ? "Abfrage" : "Abfragen"}`
      };
    }), Math.max(...counts))}
  </section>`;
}

function renderProgress(cards) {
  const summarize = (name, list) => ({
    name, total: list.length,
    learned: list.filter((card) => card.phase >= LEARNED_PHASE).length,
    average: list.reduce((sum, card) => sum + card.phase, 0) / list.length
  });
  const weakestFirst = (left, right) =>
    left.learned / left.total - right.learned / right.total || left.average - right.average;
  const subjects = [...new Set(cards.map(({ subject }) => subject))].map((subject) => ({
    ...summarize(subject.name, subject.topics.flatMap((topic) => topic.cards)),
    topics: subject.topics.filter((topic) => topic.cards.length)
      .map((topic) => summarize(topic.name, topic.cards)).sort(weakestFirst)
  })).sort(weakestFirst);
  if (!subjects.length) return "";
  return `<section class="panel">
    <h2>Lernstand: Karten ab Phase ${LEARNED_PHASE}</h2>
    ${subjects.map((subject) => `<div class="meter-group">
      ${renderMeterRow(subject.name, subject.learned, subject.total, "meter-row-main")}
      ${subject.topics.map((topic) => renderMeterRow(topic.name, topic.learned, topic.total)).join("")}
    </div>`).join("")}
  </section>`;
}

function renderProblemCards() {
  const cards = problemCards();
  if (!cards.length) return "";
  return `<section class="panel">
    <div class="page-heading">
      <h2>Problemkarten, letzte ${PROBLEM_CARD_DAYS} Tage</h2>
      <button class="button button-primary" data-action="start-problem-quiz">Diese Karten abfragen</button>
    </div>
    ${cards.map(({ subject, topic, card, wrong, total }) => `
      <div class="card-row problem-row">
        <div class="card-preview">
          <strong>${formatCardText(card.question || "Bildkarte")}</strong>
          <span>${escapeHtml(subject.name)} · ${escapeHtml(topic.name)} · Phase ${card.phase}/8</span>
        </div>
        <span class="problem-count">${wrong} von ${total} falsch</span>
        <button class="button small-button" data-action="edit-card" data-card-id="${escapeHtml(card.id)}">Bearbeiten</button>
      </div>`).join("")}
  </section>`;
}

function renderHitRates(log) {
  if (!log.length) return "";
  const rate = (entries) => ({ total: entries.length, correct: entries.filter((entry) => entry.correct).length });
  const weekStart = (day) => day - (day + 3) % 7; // Day 0 (1970-01-01) was a Thursday.
  const currentWeek = weekStart(dayNumber(Date.now()));
  const byWeek = new Map();
  for (const entry of log) {
    const week = weekStart(dayNumber(entry.at));
    if (!byWeek.has(week)) byWeek.set(week, []);
    byWeek.get(week).push(entry);
  }
  const weeks = Array.from({ length: 12 }, (_, index) => {
    const week = currentWeek - (11 - index) * 7;
    const { total, correct } = rate(byWeek.get(week) || []);
    const percent = total ? Math.round(correct / total * 100) : 0;
    const date = formatDay(week, { day: "2-digit", month: "2-digit" });
    return {
      value: percent, text: total ? percent : "–", current: index === 11,
      label: index % 2 ? date : "",
      tip: `Woche ab ${date}: ${total ? `${percent} % (${correct} von ${total})` : "keine Antworten"}`
    };
  });
  const subjects = data.subjects
    .map((subject) => ({ name: subject.name, ...rate(log.filter((entry) => entry.subjectId === subject.id)) }))
    .filter(({ total }) => total);
  // Custom quizzes ignore the schedule, so they say nothing about the phase intervals.
  const phases = Array.from({ length: 8 }, (_, index) => ({
    name: `Phase ${index + 1}`,
    ...rate(log.filter((entry) => !entry.custom && entry.phase === index + 1))
  })).filter(({ total }) => total);
  const rows = (items) => items.map(({ name, correct, total }) => renderMeterRow(name, correct, total)).join("");
  return `<section class="panel">
    <h2>Trefferquote</h2>
    <h3>Pro Woche, in %</h3>
    ${renderColumnChart(weeks, 100)}
    ${subjects.length ? `<h3 class="chart-heading">Pro Fach</h3>${rows(subjects)}` : ""}
    ${phases.length ? `<h3 class="chart-heading">Pro Phase, nur fällige Abfragen</h3>${rows(phases)}` : ""}
  </section>`;
}

function learningStreaks(days, today) {
  let longest = 0;
  let run = 0;
  let previous = null;
  for (const day of [...days].sort((left, right) => left - right)) {
    run = previous === day - 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = day;
  }
  // Today still counts as open, so a run that ended yesterday is not broken yet.
  return { longest, current: previous !== null && previous >= today - 1 ? run : 0 };
}

function renderActivity(log) {
  const today = dayNumber(Date.now());
  const counts = new Map();
  for (const entry of log) {
    const day = dayNumber(entry.at);
    counts.set(day, (counts.get(day) || 0) + 1);
  }
  const { longest, current } = learningStreaks(counts.keys(), today);
  const weekCount = 20;
  const firstDay = today - (today + 3) % 7 - (weekCount - 1) * 7;
  const level = (count) => [1, 10, 25, 50].filter((limit) => count >= limit).length;
  const cells = [];
  for (let day = firstDay; day <= today; day += 1) {
    const count = counts.get(day) || 0;
    const tip = `${formatDay(day, { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}: ${count} ${count === 1 ? "Antwort" : "Antworten"}`;
    cells.push(`<div class="heat-cell heat-${level(count)}" role="img" aria-label="${tip}" data-tip="${tip}"></div>`);
  }
  const months = [];
  for (let week = 0; week < weekCount; week += 1) {
    const month = formatDay(firstDay + week * 7, { month: "short" });
    if (month !== months.at(-1)?.month) months.push({ month, week });
  }
  // Drop a leading month label that would collide with the next one.
  if (months.length > 1 && months[1].week < 2) months.shift();
  const dayText = (count) => `${count} ${count === 1 ? "Tag" : "Tage"}`;
  return `<section class="panel">
    <h2>Lernaktivität</h2>
    ${renderStatTiles([
      ["Antworten heute", counts.get(today) || 0],
      ["Aktuelle Lernserie", dayText(current)],
      ["Längste Lernserie", dayText(longest)]
    ])}
    <div class="heatmap">
      <div class="heat-months">${months.map(({ month, week }) => `<span style="grid-column:${week + 1}">${month}</span>`).join("")}</div>
      <div class="heat-days" aria-hidden="true"><span>Mo</span><span></span><span>Mi</span><span></span><span>Fr</span><span></span><span></span></div>
      <div class="heat-grid">${cells.join("")}</div>
      <div class="heat-legend" aria-hidden="true">${["0", "1–9", "10–24", "25–49", "50+"].map((text, index) =>
        `<span><i class="heat-cell heat-${index}"></i>${text}</span>`).join("")}</div>
    </div>
  </section>`;
}

function renderAnalysisPage() {
  if (!data.subjects.some((subject) => subject.id === analysisSubjectId)) analysisSubjectId = "";
  const cards = analysisCards();
  const log = analysisLog();
  const dueTimes = cards.flatMap(({ card }) => card.reverse ? [card.dueAt, card.reverseDueAt] : [card.dueAt]);
  const now = Date.now();
  const learned = cards.filter(({ card }) => card.phase >= LEARNED_PHASE).length;
  return `
    <section class="page-heading">
      <h1>Analyse</h1>
      ${data.subjects.length ? `<label class="study-filter">Fach
        <select id="analysis-subject"><option value="">Alle Fächer</option>${subjectOptions(analysisSubjectId)}</select>
      </label>` : ""}
    </section>
    ${renderStatTiles([
      ["Karten", cards.length],
      ["Jetzt fällige Abfragen", dueTimes.filter((dueAt) => dueAt <= now).length],
      [`Ab Phase ${LEARNED_PHASE}`, `${cards.length ? Math.round(learned / cards.length * 100) : 0} %`]
    ])}
    ${renderPhaseChart(cards)}
    ${renderForecast(dueTimes)}
    ${renderProgress(cards)}
    ${renderProblemCards()}
    ${renderHitRates(log)}
    ${renderActivity(log)}`;
}

function hideChartTip() {
  chartTip.hidden = true;
}

function showChartTip(target) {
  chartTip.textContent = target.dataset.tip;
  chartTip.hidden = false;
  const box = target.getBoundingClientRect();
  const width = chartTip.offsetWidth;
  const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), document.documentElement.clientWidth - width - 8);
  const above = box.top - chartTip.offsetHeight - 6;
  chartTip.style.left = `${left}px`;
  chartTip.style.top = `${above > 8 ? above : box.bottom + 6}px`;
}

function renderSettingsPage() {
  const subject = selectedSubject();
  return `
    <section class="page-heading">
      <div><h1>Einstellungen</h1></div>
    </section>
    ${subject ? `<section class="panel">
      <h2>Phasenintervalle</h2>
        <label class="field-label settings-subject">Fach auswählen
          <select id="settings-subject">${subjectOptions(subject.id)}</select>
        </label>
        <div class="interval-grid">
          ${subject.intervalsDays.map((days, index) => `
            <label>Phase ${index + 1} (Tage)
              <input type="number" min="1" max="3650" step="1" value="${days}" data-interval="${index}">
            </label>`).join("")}
        </div>
        <button class="button button-primary" data-action="save-intervals">Intervalle speichern</button>
    </section>` : ""}
    <section class="panel">
      <h2>Import und Export</h2>
      <div class="toolbar">
        <button class="button" data-action="export-backup">Backup exportieren</button>
        <button class="button" data-action="import-backup">Backup importieren</button>
        <button class="button" data-action="import-csv">CSV/ZIP importieren</button>
      </div>
      <p class="field-hint">CSV-Spalten: <code>subject,topic,question,answer,reverse,labels</code>, optional <code>questionImage,answerImage</code>. Labels trennst du mit |. Die Überschriften dürfen auch auf Deutsch lauten. Für Fett und Kursiv verwende <code>**fett**</code> und <code>*kursiv*</code>. Für Bilder wähle eine ZIP-Datei mit der CSV und den Bilddateien; die Bildspalten enthalten die Dateinamen.</p>
    </section>`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove("visible"), 3200);
}

function openEditor(title, content, onSave, onSaved = () => {}) {
  editorTitle.textContent = title;
  editorFields.innerHTML = content;
  editorError.textContent = "";
  editorForm.onsubmit = async (event) => {
    event.preventDefault();
    editorError.textContent = "";
    const previousData = JSON.parse(JSON.stringify(data));
    const previousSubjectId = selectedSubjectId;
    try {
      await onSave(new FormData(editorForm));
    } catch (error) {
      editorError.textContent = error.message || "Speichern fehlgeschlagen.";
      return;
    }
    try {
      await saveData();
    } catch (error) {
      data = previousData;
      selectedSubjectId = previousSubjectId;
      dialog.close();
      render();
      showToast(`Speichern fehlgeschlagen: ${error.message || "Unbekannter Fehler"}`);
      return;
    }
    onSaved();
    dialog.close();
    render();
  };
  dialog.showModal();
  editorFields.querySelector("input, textarea, select")?.focus();
}

function openAddSubject() {
  openEditor("Fach hinzufügen", `
    <label class="field-label">Name des Fachs
      <input name="name" type="text" maxlength="100" required placeholder="z. B. Biologie">
    </label>`, (form) => {
    const name = form.get("name").trim();
    if (!name) throw new Error("Bitte gib einen Fachnamen ein.");
    const subject = { id: createId(), name, intervalsDays: [...DEFAULT_INTERVALS], topics: [] };
    data.subjects.push(subject);
    selectedSubjectId = subject.id;
  });
}

function openAddTopic() {
  const subject = selectedSubject();
  if (!subject) return showToast("Lege zuerst ein Fach an.");
  openEditor("Thema hinzufügen", `
    <label class="field-label">Name des Themas
      <input name="name" type="text" maxlength="100" required placeholder="z. B. Zellbiologie">
    </label>`, (form) => {
    const name = form.get("name").trim();
    if (!name) throw new Error("Bitte gib einen Themennamen ein.");
    subject.topics.push({ id: createId(), name, cards: [] });
  });
}

function openAddLabel() {
  openEditor("Label hinzufügen", `
    <label class="field-label">Name des Labels
      <input name="name" type="text" maxlength="60" required placeholder="z. B. Prüfungsrelevant">
    </label>`, (form) => {
    const name = form.get("name").trim();
    if (!name) throw new Error("Bitte gib einen Labelnamen ein.");
    if (data.labels.some((label) => label.name.toLocaleLowerCase("de") === name.toLocaleLowerCase("de"))) {
      throw new Error("Dieses Label gibt es bereits.");
    }
    data.labels.push({ id: createId(), name });
  });
}

function openCreateCustomQuiz() {
  if (!data.subjects.length) return showToast("Lege zuerst ein Fach mit Karten an.");
  const subject = selectedSubject();
  openEditor("Individuelle Abfrage erstellen", `
    <label class="field-label">Name der Abfrage
      <input name="name" type="text" maxlength="80" required placeholder="z. B. Zellbiologie-Prüfung">
    </label>
    <label class="field-label">Fach
      <select name="subjectId" id="custom-quiz-subject">
        <option value="">Alle Fächer</option>
        ${subjectOptions(subject?.id)}
      </select>
    </label>
    <label class="field-label">Thema/Kapitel
      <select name="topicId" id="custom-quiz-topic">${customQuizTopicOptions(subject?.id)}</select>
    </label>
    <label class="field-label">Label
      <select name="labelId">
        <option value="">Alle Labels</option>
        ${data.labels.map((label) => `<option value="${escapeHtml(label.id)}">${escapeHtml(label.name)}</option>`).join("")}
      </select>
    </label>
    <label class="checkbox-row"><input type="checkbox" name="resetWrongToPhaseOne">
      Bei falscher Antwort die Karte in Phase 1 verschieben
    </label>`,
    async (form) => {
      const name = form.get("name").trim();
      if (!name) throw new Error("Bitte gib der Abfrage einen Namen.");
      const quiz = {
        id: createId(),
        name,
        subjectId: form.get("subjectId") || "",
        topicId: form.get("topicId") || "",
        labelId: form.get("labelId") || "",
        resetWrongToPhaseOne: form.has("resetWrongToPhaseOne"),
        cardIds: []
      };
      quiz.cardIds = allCards()
        .filter((cardInfo) => customQuizMatches(cardInfo, quiz))
        .map(({ card }) => card.id);
      if (!quiz.cardIds.length) throw new Error("Mit diesen Filtern wurden keine Karten gefunden.");
      data.customQuizzes ||= [];
      data.customQuizzes.push(quiz);
    });
}
function cardEditorContent(subject, topicId, existing) {
  const topicOptions = subject.topics.map((topic) =>
    `<option value="${escapeHtml(topic.id)}" ${topic.id === topicId ? "selected" : ""}>${escapeHtml(topic.name)}</option>`
  ).join("");
  return `
    <label class="field-label">Thema
      <select name="topicId" required>${topicOptions}</select>
    </label>
    <label class="field-label">Frage
      <textarea name="question" maxlength="6000" placeholder="Frage oder Beschreibung">${escapeHtml(existing?.question || "")}</textarea>
    </label>
    <label class="field-label">Bild zur Frage
      <input name="questionImage" type="file" accept="image/*">
    </label>
    ${existing?.questionImage ? '<label class="checkbox-row"><input type="checkbox" name="removeQuestionImage"> Vorhandenes Fragebild entfernen</label>' : ""}
    <label class="field-label">Antwort
      <textarea name="answer" maxlength="6000" placeholder="Antwort">${escapeHtml(existing?.answer || "")}</textarea>
    </label>
    <label class="field-label">Bild zur Antwort
      <input name="answerImage" type="file" accept="image/*">
    </label>
    ${existing?.answerImage ? '<label class="checkbox-row"><input type="checkbox" name="removeAnswerImage"> Vorhandenes Antwortbild entfernen</label>' : ""}
    ${data.labels.length ? `<fieldset class="label-fieldset"><legend>Labels (fachübergreifend)</legend>
      ${data.labels.map((label) => `<label class="checkbox-row"><input type="checkbox" name="labels" value="${escapeHtml(label.id)}" ${(existing?.labels || []).includes(label.id) ? "checked" : ""}> ${escapeHtml(label.name)}</label>`).join("")}
    </fieldset>` : ""}
    <label class="checkbox-row"><input type="checkbox" name="reverse" ${existing?.reverse ? "checked" : ""}>
      Diese Karte auch umgedreht abfragen (Frage und Antwort tauschen)
    </label>`;
}

function readFileAsDataUrl(file) {
  if (!file) return Promise.resolve(null);
  if (!file.type.startsWith("image/")) return Promise.reject(new Error("Bitte wähle eine Bilddatei aus."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Das Bild konnte nicht gelesen werden."));
    reader.readAsDataURL(file);
  });
}

async function openCardEditor(existingCard = null, initialTopicId = null) {
  const existingInfo = existingCard && allCards().find(({ card }) => card.id === existingCard.id);
  const subject = existingInfo?.subject || selectedSubject();
  if (!subject) return showToast("Lege zuerst ein Fach an.");
  if (!subject.topics.length) return showToast("Lege zuerst ein Thema an.");
  const existingTopic = existingInfo?.topic;
  openEditor(existingCard ? "Karte bearbeiten" : "Karte hinzufügen",
    cardEditorContent(subject, existingTopic?.id || initialTopicId || subject.topics[0].id, existingCard),
    async (form) => {
      const questionImageFile = form.get("questionImage");
      const answerImageFile = form.get("answerImage");
      const questionImage = await readFileAsDataUrl(questionImageFile?.size ? questionImageFile : null);
      const answerImage = await readFileAsDataUrl(answerImageFile?.size ? answerImageFile : null);
      const questionText = form.get("question").trim();
      const answerText = form.get("answer").trim();
      const existingQuestionImage = existingCard?.questionImage && !form.has("removeQuestionImage");
      const existingAnswerImage = existingCard?.answerImage && !form.has("removeAnswerImage");
      if ((!questionText && !questionImage && !existingQuestionImage) ||
          (!answerText && !answerImage && !existingAnswerImage)) {
        throw new Error("Ergänze auf Frage- und Antwortseite jeweils Text oder ein Bild.");
      }

      const targetTopic = subject.topics.find((topic) => topic.id === form.get("topicId"));
      if (!targetTopic) throw new Error("Das ausgewählte Thema ist nicht mehr vorhanden.");
      if (existingCard && existingTopic && existingTopic !== targetTopic) {
        existingTopic.cards = existingTopic.cards.filter((card) => card.id !== existingCard.id);
        targetTopic.cards.push(existingCard);
      }
      const now = Date.now();
      const card = existingCard || {
        id: createId(), phase: 1, dueAt: now, reversePhase: 1, reverseDueAt: now
      };
      card.question = questionText;
      card.answer = answerText;
      card.labels = form.getAll("labels");
      card.questionImage = questionImage || (form.has("removeQuestionImage") ? null : card.questionImage || null);
      card.answerImage = answerImage || (form.has("removeAnswerImage") ? null : card.answerImage || null);
      card.reverse = form.has("reverse");
      if (!card.reverse) {
        card.reversePhase = 1;
        card.reverseDueAt = now;
      }
      if (!existingCard) targetTopic.cards.push(card);
    }, () => {
      if (!existingCard) return;
      const updatedInfo = findCard(existingCard.id);
      if (!updatedInfo) return;
      if (currentStudy?.card.id === existingCard.id) {
        currentStudy = { ...currentStudy, ...updatedInfo };
      }
      if (currentCustomStudy?.card.id === existingCard.id) {
        currentCustomStudy = updatedInfo;
      }
    });
}

function openCardPhaseEditor(card) {
  const subject = selectedSubject();
  if (!subject) return;
  const phaseOptions = (selectedPhase) => Array.from({ length: 8 }, (_, index) => {
    const phase = index + 1;
    return `<option value="${phase}" ${phase === selectedPhase ? "selected" : ""}>Phase ${phase}</option>`;
  }).join("");

  openEditor("Karte in andere Phase verschieben", `
    <label class="field-label">Vorwärts-Abfrage
      <select name="phase">${phaseOptions(card.phase || 1)}</select>
    </label>
    ${card.reverse ? `
      <label class="field-label">Umgedrehte Abfrage
        <select name="reversePhase">${phaseOptions(card.reversePhase || 1)}</select>
      </label>` : ""}`,
    (form) => {
      const now = Date.now();
      const phase = Number(form.get("phase"));
      if (!Number.isInteger(phase) || phase < 1 || phase > 8) {
        throw new Error("Bitte wähle eine gültige Phase.");
      }
      card.phase = phase;
      card.dueAt = phase === 1 ? now : now + subject.intervalsDays[phase - 1] * 24 * 60 * 60 * 1000;

      if (card.reverse) {
        const reversePhase = Number(form.get("reversePhase"));
        if (!Number.isInteger(reversePhase) || reversePhase < 1 || reversePhase > 8) {
          throw new Error("Bitte wähle eine gültige Phase.");
        }
        card.reversePhase = reversePhase;
        card.reverseDueAt = reversePhase === 1
          ? now
          : now + subject.intervalsDays[reversePhase - 1] * 24 * 60 * 60 * 1000;
      }
    });
}

function openBulkCardPhaseEditor(cards) {
  const phaseOptions = (selectedPhase) => Array.from({ length: 8 }, (_, index) => {
    const phase = index + 1;
    return `<option value="${phase}" ${phase === selectedPhase ? "selected" : ""}>Phase ${phase}</option>`;
  }).join("");
  const hasReverse = cards.some(({ card }) => card.reverse);
  openEditor(`${cards.length} Karten in andere Phase verschieben`, `
    <label class="field-label">Vorwärts-Abfrage
      <select name="phase">${phaseOptions(1)}</select>
    </label>
    ${hasReverse ? `
      <label class="field-label">Umgedrehte Abfrage
        <select name="reversePhase">${phaseOptions(1)}</select>
      </label>` : ""}`,
    (form) => {
      const phase = Number(form.get("phase"));
      const reversePhase = Number(form.get("reversePhase"));
      if (!Number.isInteger(phase) || phase < 1 || phase > 8 ||
          (hasReverse && (!Number.isInteger(reversePhase) || reversePhase < 1 || reversePhase > 8))) {
        throw new Error("Bitte wähle eine gültige Phase.");
      }
      const now = Date.now();
      for (const { subject, card } of cards) {
        card.phase = phase;
        card.dueAt = phase === 1 ? now : now + subject.intervalsDays[phase - 1] * 24 * 60 * 60 * 1000;
        if (card.reverse) {
          card.reversePhase = reversePhase;
          card.reverseDueAt = reversePhase === 1
            ? now
            : now + subject.intervalsDays[reversePhase - 1] * 24 * 60 * 60 * 1000;
        }
      }
    },
    () => {
      for (const { card } of cards) selectedCardIds.delete(card.id);
    });
}

function findCard(cardId) {
  for (const { subject, topic, card } of allCards()) {
    if (card.id === cardId) return { subject, topic, card };
  }
  return null;
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportBackup() {
  const date = new Date().toISOString().slice(0, 10);
  downloadFile(`karteikarten-backup-${date}.json`, JSON.stringify(data), "application/json");
  showToast("Backup wurde exportiert.");
}

function normalizeAnswer(value) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().replace(/\s+/g, " ").toLocaleLowerCase("de");
}

function compareAnswer() {
  const typed = document.querySelector("#typed-answer")?.value || "";
  if (!typed.trim()) return showToast("Schreibe zuerst eine Antwort oder decke die Lösung auf.");
  typedAnswer = typed;
  const expected = currentStudy.direction === "reverse" ? currentStudy.card.question : currentStudy.card.answer;
  const correct = normalizeAnswer(typed) === normalizeAnswer(expected || "");
  typedComparison = correct
    ? "Der Text stimmt genau mit der Musterantwort überein. Du kannst dein Ergebnis trotzdem selbst wählen."
    : "Der Text weicht von der Musterantwort ab. Entscheide selbst, ob du die Antwort wusstest.";
  answerRevealed = true;
  render();
}

function logAnswer({ subject, card }, direction, correct, custom) {
  data.reviewLog.push({
    at: Date.now(), cardId: card.id, subjectId: subject.id,
    phase: direction === "reverse" ? card.reversePhase : card.phase,
    direction, correct, custom
  });
}

async function recordAnswer(correct) {
  const { card, direction, subject } = currentStudy;
  const phaseProperty = direction === "reverse" ? "reversePhase" : "phase";
  const dueProperty = direction === "reverse" ? "reverseDueAt" : "dueAt";
  const failedKey = `${card.id}:${direction}`;
  logAnswer(currentStudy, direction, correct, false);
  const phase = correct ? Math.min(8, card[phaseProperty] + 1) : 1;
  card[phaseProperty] = phase;
  if (correct) {
    const intervalDays = subject.intervalsDays[phase - 1];
    card[dueProperty] = Date.now() + intervalDays * 24 * 60 * 60 * 1000;
    failedStudyOrder = failedStudyOrder.filter((key) => key !== failedKey);
  } else {
    card[dueProperty] = Date.now();
    failedStudyOrder = failedStudyOrder.filter((key) => key !== failedKey);
    failedStudyOrder.push(failedKey);
  }
  currentStudy = null;
  answerRevealed = false;
  typedComparison = null;
  typedAnswer = "";
  try {
    await saveData();
    render();
  } catch (error) {
    showToast(`Lernstand konnte nicht gespeichert werden: ${error.message}`);
  }
}

function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"' && quoted && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error("Die CSV-Datei enthält ein nicht geschlossenes Anführungszeichen.");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  if (rows.length < 2) throw new Error("Die CSV-Datei enthält keine Karten.");

  const normalizeHeader = (value) => value.trim().toLocaleLowerCase("de");
  const headers = rows[0].map(normalizeHeader);
  const aliases = {
    subject: ["subject", "fach"], topic: ["topic", "thema", "kapitel"],
    question: ["question", "frage", "vorderseite"], answer: ["answer", "antwort", "rückseite", "rueckseite"],
    questionImage: ["questionimage", "fragebild", "vorderseitebild", "frage_bild"],
    answerImage: ["answerimage", "antwortbild", "rückseitebild", "rueckseitebild", "antwort_bild"],
    reverse: ["reverse", "umgedreht", "vertauschen"], labels: ["labels", "label", "tags", "etiketten"]
  };
  const columns = Object.fromEntries(Object.entries(aliases).map(([key, names]) =>
    [key, headers.findIndex((header) => names.includes(header))]
  ));
  for (const required of ["subject", "topic"]) {
    if (columns[required] < 0) throw new Error(`CSV-Spalte „${required}“ fehlt.`);
  }
  return rows.slice(1).map((cells, index) => {
    const get = (column) => column < 0 ? "" : (cells[column] || "").trim();
    const question = get(columns.question);
    const answer = get(columns.answer);
    const questionImage = get(columns.questionImage);
    const answerImage = get(columns.answerImage);
    if (!get(columns.subject) || !get(columns.topic) || (!question && !questionImage) || (!answer && !answerImage)) {
      throw new Error(`In CSV-Zeile ${index + 2} brauchen Frage und Antwort jeweils Text oder ein Bild.`);
    }
    return {
      subject: get(columns.subject), topic: get(columns.topic), question, answer,
      questionImage, answerImage,
      reverse: ["true", "1", "yes", "ja", "x"].includes(get(columns.reverse).toLocaleLowerCase("de")),
      labels: get(columns.labels).split("|").map((label) => label.trim()).filter(Boolean)
    };
  });
}

function normalizeZipPath(value) {
  return value.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/^\/+/, "").toLocaleLowerCase("de");
}

async function readZipEntries(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let eocdOffset = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error("Keine gültige ZIP-Datei.");

  const entryCount = view.getUint16(eocdOffset + 10, true);
  let centralOffset = view.getUint32(eocdOffset + 16, true);
  const entries = [];
  const decoder = new TextDecoder();

  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(centralOffset, true) !== 0x02014b50) throw new Error("Ungültiger ZIP-Inhalt.");
    const method = view.getUint16(centralOffset + 10, true);
    const compressedSize = view.getUint32(centralOffset + 20, true);
    const uncompressedSize = view.getUint32(centralOffset + 24, true);
    const nameLength = view.getUint16(centralOffset + 28, true);
    const extraLength = view.getUint16(centralOffset + 30, true);
    const commentLength = view.getUint16(centralOffset + 32, true);
    const flag = view.getUint16(centralOffset + 8, true);
    const localOffset = view.getUint32(centralOffset + 42, true);
    const nameBytes = bytes.slice(centralOffset + 46, centralOffset + 46 + nameLength);
    const name = (flag & 0x800) ? decoder.decode(nameBytes) : decoder.decode(nameBytes);
    centralOffset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) continue;
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    let data = bytes.slice(dataOffset, dataOffset + compressedSize);

    if (method === 8) {
      if (!("DecompressionStream" in globalThis)) {
        throw new Error("ZIP-Kompression wird von diesem Browser nicht unterstützt.");
      }
      const decompressed = await new Response(
        new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))
      ).arrayBuffer();
      data = new Uint8Array(decompressed);
      if (data.length !== uncompressedSize) throw new Error(`Die Datei „${name}“ konnte nicht entpackt werden.`);
    } else if (method !== 0) {
      throw new Error(`Die ZIP-Datei verwendet eine nicht unterstützte Kompression für „${name}“.`);
    }
    entries.push({ name, data });
  }
  return entries;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Das Bild konnte nicht gelesen werden."));
    reader.readAsDataURL(blob);
  });
}

function mimeForImageName(name) {
  const extension = name.split(".").pop()?.toLocaleLowerCase("de");
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" }[extension] || "application/octet-stream";
}

async function importZipFile(file) {
  try {
    const entries = await readZipEntries(await file.arrayBuffer());
    const csvEntry = entries.find((entry) => normalizeZipPath(entry.name).endsWith(".csv"));
    if (!csvEntry) throw new Error("Die ZIP-Datei enthält keine CSV-Datei.");

    const imported = parseCsv(new TextDecoder().decode(csvEntry.data));
    const imageEntries = new Map(entries
      .filter((entry) => mimeForImageName(entry.name) !== "application/octet-stream")
      .map((entry) => [normalizeZipPath(entry.name), entry]));

    const resolveImage = async (value) => {
      if (!value) return null;
      const normalized = normalizeZipPath(value);
      let entry = imageEntries.get(normalized);
      if (!entry) {
        entry = [...imageEntries.entries()].find(([name]) => name.split("/").pop() === normalized.split("/").pop())?.[1];
      }
      if (!entry) throw new Error(`Bild „${value}“ wurde nicht in der ZIP-Datei gefunden.`);
      return blobToDataUrl(new Blob([entry.data], { type: mimeForImageName(entry.name) }));
    };

    for (const item of imported) {
      const labelIds = item.labels.map((name) => {
        let label = data.labels.find((value) => value.name.toLocaleLowerCase("de") === name.toLocaleLowerCase("de"));
        if (!label) {
          label = { id: createId(), name };
          data.labels.push(label);
        }
        return label.id;
      });
      let subject = data.subjects.find((value) => value.name.toLocaleLowerCase("de") === item.subject.toLocaleLowerCase("de"));
      if (!subject) {
        subject = { id: createId(), name: item.subject, intervalsDays: [...DEFAULT_INTERVALS], topics: [] };
        data.subjects.push(subject);
      }
      let topic = subject.topics.find((value) => value.name.toLocaleLowerCase("de") === item.topic.toLocaleLowerCase("de"));
      if (!topic) {
        topic = { id: createId(), name: item.topic, cards: [] };
        subject.topics.push(topic);
      }
      const now = Date.now();
      topic.cards.push({
        id: createId(), question: item.question, answer: item.answer,
        labels: labelIds,
        questionImage: await resolveImage(item.questionImage),
        answerImage: await resolveImage(item.answerImage),
        reverse: item.reverse,
        phase: 1, dueAt: now, reversePhase: 1, reverseDueAt: now
      });
      selectedSubjectId = subject.id;
    }
    await saveData();
    setPage("cards");
    showToast(`${imported.length} Karten importiert.`);
  } catch (error) {
    showToast(`ZIP-Import fehlgeschlagen: ${error.message}`);
  } finally {
    csvInput.value = "";
  }
}

function importCsvFile(file) {
  if (/\.zip$/i.test(file.name)) return importZipFile(file);
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const imported = parseCsv(String(reader.result || ""));
      for (const item of imported) {
        if (item.questionImage || item.answerImage) {
          throw new Error("Bilder werden nur aus einer ZIP-Datei importiert.");
        }
        const labelIds = item.labels.map((name) => {
          let label = data.labels.find((value) => value.name.toLocaleLowerCase("de") === name.toLocaleLowerCase("de"));
          if (!label) {
            label = { id: createId(), name };
            data.labels.push(label);
          }
          return label.id;
        });
        let subject = data.subjects.find((value) => value.name.toLocaleLowerCase("de") === item.subject.toLocaleLowerCase("de"));
        if (!subject) {
          subject = { id: createId(), name: item.subject, intervalsDays: [...DEFAULT_INTERVALS], topics: [] };
          data.subjects.push(subject);
        }
        let topic = subject.topics.find((value) => value.name.toLocaleLowerCase("de") === item.topic.toLocaleLowerCase("de"));
        if (!topic) {
          topic = { id: createId(), name: item.topic, cards: [] };
          subject.topics.push(topic);
        }
        const now = Date.now();
        topic.cards.push({
          id: createId(), question: item.question, answer: item.answer,
          labels: labelIds,
          questionImage: null, answerImage: null, reverse: item.reverse,
          phase: 1, dueAt: now, reversePhase: 1, reverseDueAt: now
        });
        selectedSubjectId = subject.id;
      }
      await saveData();
      setPage("cards");
      showToast(`${imported.length} Karten importiert.`);
    } catch (error) {
      showToast(`CSV-Import fehlgeschlagen: ${error.message}`);
    } finally {
      csvInput.value = "";
    }
  };
  reader.onerror = () => showToast("Die CSV-Datei konnte nicht gelesen werden.");
  reader.readAsText(file);
}

function validateBackup(value) {
  if (!value || value.version !== 1 || !Array.isArray(value.subjects)) {
    throw new Error("Das Backup hat ein unbekanntes Format.");
  }
  for (const subject of value.subjects) {
    if (typeof subject.name !== "string" || !Array.isArray(subject.topics) ||
        !Array.isArray(subject.intervalsDays) || subject.intervalsDays.length !== 8 ||
        subject.intervalsDays.some((days) => !Number.isInteger(days) || days < 1 || days > 3650)) {
      throw new Error("Im Backup sind Fach- oder Phasendaten ungültig.");
    }
    for (const topic of subject.topics) {
      if (typeof topic.name !== "string" || !Array.isArray(topic.cards)) {
        throw new Error("Im Backup sind Themendaten ungültig.");
      }
      for (const card of topic.cards) {
        if (typeof card.id !== "string" || typeof card.question !== "string" ||
            typeof card.answer !== "string" || !Number.isInteger(card.phase) ||
            card.phase < 1 || card.phase > 8 || typeof card.dueAt !== "number") {
          throw new Error("Im Backup sind Kartendaten ungültig.");
        }
        if (card.reverse && (!Number.isInteger(card.reversePhase) ||
            card.reversePhase < 1 || card.reversePhase > 8 || typeof card.reverseDueAt !== "number")) {
          throw new Error("Im Backup ist der Lernstand einer umgedrehten Karte ungültig.");
        }
        if (card.labels !== undefined && (!Array.isArray(card.labels) ||
            card.labels.some((labelId) => typeof labelId !== "string"))) {
          throw new Error("Im Backup sind Kartenlabels ungültig.");
        }
      }
    }
  }
  if (value.labels !== undefined && (!Array.isArray(value.labels) ||
      value.labels.some((label) => typeof label.id !== "string" || typeof label.name !== "string"))) {
    throw new Error("Im Backup sind Labels ungültig.");
  }
  value.labels ||= [];
  if (value.customQuizzes !== undefined && (!Array.isArray(value.customQuizzes) ||
      value.customQuizzes.some((quiz) =>
        typeof quiz.id !== "string" ||
        typeof quiz.name !== "string" ||
        typeof quiz.subjectId !== "string" ||
        typeof quiz.topicId !== "string" ||
        typeof quiz.labelId !== "string" ||
        typeof quiz.resetWrongToPhaseOne !== "boolean" ||
        !Array.isArray(quiz.cardIds) ||
        quiz.cardIds.some((cardId) => typeof cardId !== "string")))) {
    throw new Error("Im Backup sind individuelle Abfragen ungültig.");
  }
  value.customQuizzes ||= [];
  if (value.reviewLog !== undefined && (!Array.isArray(value.reviewLog) ||
      value.reviewLog.some((entry) =>
        !entry || !Number.isFinite(entry.at) ||
        typeof entry.cardId !== "string" ||
        typeof entry.subjectId !== "string" ||
        !Number.isInteger(entry.phase) || entry.phase < 1 || entry.phase > 8 ||
        typeof entry.correct !== "boolean"))) {
    throw new Error("Im Backup ist das Antwortprotokoll ungültig.");
  }
  value.reviewLog ||= [];
  for (const { card } of value.subjects.flatMap((subject) =>
    subject.topics.flatMap((topic) => topic.cards.map((card) => ({ card })))
  )) card.labels ||= [];
  return value;
}

function importBackupFile(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const imported = validateBackup(JSON.parse(String(reader.result || "")));
      if (!window.confirm("Das Backup ersetzt die aktuell auf diesem Gerät gespeicherten Fächer und Karten. Fortfahren?")) return;
      data = imported;
      selectedSubjectId = data.subjects[0]?.id || null;
      selectedLabelId = "";
      selectedTopicId = "";
      currentStudy = null;
      selectedCardIds.clear();
      await saveData();
      setPage("study");
      showToast("Backup importiert.");
    } catch (error) {
      showToast(`Backup-Import fehlgeschlagen: ${error.message}`);
    } finally {
      backupInput.value = "";
    }
  };
  reader.onerror = () => showToast("Die Backup-Datei konnte nicht gelesen werden.");
  reader.readAsText(file);
}

function startCustomQuiz(quizId) {
  activeCustomQuizId = quizId;
  currentCustomStudy = null;
  customAnswerRevealed = false;
  customTypedComparison = null;
  customTypedAnswer = "";
  setPage("study");
}

async function startGeneratedQuiz(id, name, cardIds) {
  const existing = data.customQuizzes.find((quiz) => quiz.id === id);
  if (existing) {
    existing.cardIds = cardIds;
  } else {
    data.customQuizzes.push({
      id, name, subjectId: "", topicId: "", labelId: "", resetWrongToPhaseOne: false, cardIds
    });
  }
  await saveData();
  startCustomQuiz(id);
}

function startPhaseOneQuiz() {
  const cardIds = allCards().filter(({ card }) => card.phase === 1).map(({ card }) => card.id);
  if (!cardIds.length) return showToast("In Phase 1 sind gerade keine Karten.");
  return startGeneratedQuiz(PHASE_ONE_QUIZ_ID, "Alle Karten in Phase 1", cardIds);
}

function startProblemQuiz() {
  const cardIds = problemCards().map(({ card }) => card.id);
  if (!cardIds.length) return;
  return startGeneratedQuiz(PROBLEM_QUIZ_ID, "Problemkarten", cardIds);
}

async function handleAction(action, target) {
  if (action === "open-add-subject") return openAddSubject();
  if (action === "open-add-topic") return openAddTopic();
  if (action === "open-add-label") return openAddLabel();
  if (action === "open-add-card") return openCardEditor(null, target.dataset.topicId);
  if (action === "create-custom-quiz") return openCreateCustomQuiz();
  if (action === "start-phase-one-quiz") return startPhaseOneQuiz();
  if (action === "start-problem-quiz") return startProblemQuiz();
  if (action === "start-custom-quiz") {
    if (!data.customQuizzes.some((quiz) => quiz.id === target.dataset.quizId)) return;
    return startCustomQuiz(target.dataset.quizId);
  }
  if (action === "stop-custom-quiz") {
    activeCustomQuizId = null;
    currentCustomStudy = null;
    customAnswerRevealed = false;
    customTypedComparison = null;
    customTypedAnswer = "";
    return render();
  }
  if (action === "delete-custom-quiz") {
    const quiz = data.customQuizzes.find((item) => item.id === target.dataset.quizId);
    if (!quiz || !window.confirm(`Individuelle Abfrage „${quiz.name}“ löschen?`)) return;
    data.customQuizzes = data.customQuizzes.filter((item) => item.id !== quiz.id);
    if (activeCustomQuizId === quiz.id) activeCustomQuizId = null;
    await saveData();
    return render();
  }
  if (action === "toggle-custom-reset") {
    const quiz = activeCustomQuiz();
    if (!quiz) return;
    quiz.resetWrongToPhaseOne = !quiz.resetWrongToPhaseOne;
    await saveData();
    return render();
  }
  if (action === "custom-reveal-answer") {
    customTypedAnswer = document.querySelector("#custom-typed-answer")?.value || "";
    customAnswerRevealed = true;
    return render();
  }
  if (action === "custom-compare-answer") {
    const typed = document.querySelector("#custom-typed-answer")?.value || "";
    if (!typed.trim()) return showToast("Schreibe zuerst eine Antwort oder decke die Lösung auf.");
    customTypedAnswer = typed;
    const expected = currentCustomStudy?.card.answer || "";
    const correct = normalizeAnswer(typed) === normalizeAnswer(expected);
    customTypedComparison = correct
      ? "Der Text stimmt genau mit der Musterantwort überein."
      : "Der Text weicht von der Musterantwort ab.";
    customAnswerRevealed = true;
    return render();
  }
  if (action === "custom-answer-wrong") {
    const quiz = activeCustomQuiz();
    if (!quiz || !currentCustomStudy) return;
    logAnswer(currentCustomStudy, "forward", false, true);
    const cardId = currentCustomStudy.card.id;
    quiz.cardIds = quiz.cardIds.filter((id) => id !== cardId);
    quiz.cardIds.push(cardId);
    if (quiz.resetWrongToPhaseOne) {
      currentCustomStudy.card.phase = 1;
      currentCustomStudy.card.dueAt = Date.now();
      if (currentCustomStudy.card.reverse) {
        currentCustomStudy.card.reversePhase = 1;
        currentCustomStudy.card.reverseDueAt = Date.now();
      }
    }
    currentCustomStudy = null;
    customAnswerRevealed = false;
    customTypedComparison = null;
    customTypedAnswer = "";
    await saveData();
    return render();
  }
  if (action === "custom-answer-correct") {
    const quiz = activeCustomQuiz();
    if (!quiz || !currentCustomStudy) return;
    logAnswer(currentCustomStudy, "forward", true, true);
    quiz.cardIds = quiz.cardIds.filter((id) => id !== currentCustomStudy.card.id);
    currentCustomStudy = null;
    customAnswerRevealed = false;
    customTypedComparison = null;
    customTypedAnswer = "";
    if (!quiz.cardIds.length) {
      data.customQuizzes = data.customQuizzes.filter((item) => item.id !== quiz.id);
      activeCustomQuizId = null;
      await saveData();
      showToast(`Abfrage „${quiz.name}“ abgeschlossen und gelöscht.`);
      return render();
    }
    await saveData();
    return render();
  }
  if (action === "close-dialog") return dialog.close();
  if (action === "export-backup") return exportBackup();
  if (action === "import-backup") return backupInput.click();
  if (action === "import-csv") return csvInput.click();
  if (action === "reveal-answer") {
    typedAnswer = document.querySelector("#typed-answer")?.value || "";
    answerRevealed = true;
    return render();
  }
  if (action === "compare-answer") return compareAnswer();
  if (action === "answer-correct") return recordAnswer(true);
  if (action === "answer-wrong") return recordAnswer(false);
  if (action === "toggle-topic") {
    const topicId = target.dataset.topicId;
    if (openTopicIds.has(topicId)) openTopicIds.delete(topicId);
    else openTopicIds.add(topicId);
    return render();
  }
  if (action === "save-intervals") {
    const subject = selectedSubject();
    if (!subject) return;
    const values = [...document.querySelectorAll("[data-interval]")].map((input) => Number(input.value));
    if (values.some((days) => !Number.isInteger(days) || days < 1 || days > 3650)) {
      return showToast("Intervalle müssen ganze Zahlen zwischen 1 und 3650 Tagen sein.");
    }
    subject.intervalsDays = values;
    await saveData();
    render();
    return showToast("Phasenintervalle gespeichert.");
  }
  if (action === "edit-card") {
    const found = findCard(target.dataset.cardId);
    if (found) return openCardEditor(found.card);
  }
  if (action === "move-card-phase") {
    const found = findCard(target.dataset.cardId);
    if (found) return openCardPhaseEditor(found.card);
  }
  if (action === "bulk-move-card-phase") {
    const cards = [...selectedCardIds].map(findCard).filter(Boolean);
    if (!cards.length) return showToast("Wähle zuerst mindestens eine Karte aus.");
    return openBulkCardPhaseEditor(cards);
  }
  if (action === "toggle-select-subject-cards") {
    const subject = selectedSubject();
    if (!subject) return;
    const cards = subject.topics.flatMap((topic) => topic.cards);
    const allSelected = cards.length > 0 && cards.every((card) => selectedCardIds.has(card.id));
    for (const card of cards) {
      if (allSelected) selectedCardIds.delete(card.id);
      else selectedCardIds.add(card.id);
    }
    return render();
  }
  if (action === "delete-card") {
    const found = findCard(target.dataset.cardId);
    if (!found || !window.confirm("Diese Karte wirklich löschen?")) return;
    found.topic.cards = found.topic.cards.filter((card) => card.id !== found.card.id);
    selectedCardIds.delete(found.card.id);
    for (const quiz of data.customQuizzes) {
      quiz.cardIds = quiz.cardIds.filter((id) => id !== found.card.id);
    }
  }
  if (action === "delete-topic") {
    const subject = selectedSubject();
    const topic = subject?.topics.find((item) => item.id === target.dataset.topicId);
    if (!topic || !window.confirm(`Thema „${topic.name}“ und alle Karten darin löschen?`)) return;
    openTopicIds.delete(topic.id);
    const deletedCardIds = new Set(topic.cards.map((card) => card.id));
    if (selectedTopicId === topic.id) selectedTopicId = "";
    for (const id of deletedCardIds) selectedCardIds.delete(id);
    for (const quiz of data.customQuizzes) {
      quiz.cardIds = quiz.cardIds.filter((id) => !deletedCardIds.has(id));
    }
    subject.topics = subject.topics.filter((item) => item.id !== topic.id);
  }
  if (action === "rename-subject") {
    const subject = selectedSubject();
    if (!subject) return;
    openEditor("Fach umbenennen", `
      <label class="field-label">Name des Fachs
        <input name="name" type="text" maxlength="100" required value="${escapeHtml(subject.name)}">
      </label>`, (form) => {
      const name = form.get("name").trim();
      if (!name) throw new Error("Bitte gib einen Fachnamen ein.");
      subject.name = name;
    });
    return;
  }
  if (action === "delete-subject") {
    const subject = selectedSubject();
    if (!subject || !window.confirm(`Fach „${subject.name}“ und alle Themen und Karten löschen?`)) return;
    const deletedCardIds = new Set(subject.topics.flatMap((topic) => topic.cards.map((card) => card.id)));
    if (subject.topics.some((topic) => topic.id === selectedTopicId)) selectedTopicId = "";
    for (const id of deletedCardIds) selectedCardIds.delete(id);
    for (const quiz of data.customQuizzes) {
      quiz.cardIds = quiz.cardIds.filter((id) => !deletedCardIds.has(id));
    }
    data.subjects = data.subjects.filter((item) => item.id !== subject.id);
    selectedSubjectId = data.subjects[0]?.id || null;
  }
  if (action === "delete-label") {
    const label = data.labels.find((item) => item.id === target.dataset.labelId);
    if (!label || !window.confirm(`Label „${label.name}“ von allen Karten entfernen und löschen?`)) return;
    data.labels = data.labels.filter((item) => item.id !== label.id);
    for (const { card } of allCards()) card.labels = (card.labels || []).filter((id) => id !== label.id);
    if (selectedLabelId === label.id) selectedLabelId = "";
  }
  if (action === "install" && pendingInstallPrompt) {
    pendingInstallPrompt.prompt();
    await pendingInstallPrompt.userChoice;
    pendingInstallPrompt = null;
    document.querySelector(".install-button").hidden = true;
    return;
  }
  if (["delete-card", "delete-topic", "delete-subject", "delete-label"].includes(action)) {
    await saveData();
    render();
  }
}

document.addEventListener("click", (event) => {
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) {
    event.preventDefault();
    setPage(pageButton.dataset.page);
    return;
  }
  const actionButton = event.target.closest("[data-action]");
  if (actionButton) {
    handleAction(actionButton.dataset.action, actionButton).catch((error) =>
      showToast(`Fehler: ${error.message}`)
    );
  }
});

document.addEventListener("change", (event) => {
  if (event.target.id === "custom-quiz-subject") {
    const topicSelect = document.querySelector("#custom-quiz-topic");
    if (topicSelect) topicSelect.innerHTML = customQuizTopicOptions(event.target.value);
  }
  if (event.target.id === "analysis-subject") {
    analysisSubjectId = event.target.value;
    render();
  } else if (event.target.id === "study-label") {
    selectedLabelId = event.target.value;
    currentStudy = null;
    render();
  } else if (event.target.id === "study-topic") {
    selectedTopicId = event.target.value;
    currentStudy = null;
    render();
  } else if (event.target.matches("[data-select-card]")) {
    const cardId = event.target.dataset.selectCard;
    if (event.target.checked) selectedCardIds.add(cardId);
    else selectedCardIds.delete(cardId);
    render();
  } else if (event.target.id === "card-subject" || event.target.id === "settings-subject") {
    selectedSubjectId = event.target.value;
    if (event.target.id === "card-subject") selectedCardIds.clear();
    render();
  }
});

document.addEventListener("pointerover", (event) => {
  const target = event.target.closest?.("[data-tip]");
  if (target) showChartTip(target);
  else hideChartTip();
});
window.addEventListener("scroll", hideChartTip, { passive: true });

document.addEventListener("input", (event) => {
  if (event.target.id === "typed-answer") typedAnswer = event.target.value;
  else if (event.target.id === "custom-typed-answer") customTypedAnswer = event.target.value;
});

backupInput.addEventListener("change", () => {
  if (backupInput.files?.[0]) importBackupFile(backupInput.files[0]);
});
csvInput.addEventListener("change", () => {
  if (csvInput.files?.[0]) importCsvFile(csvInput.files[0]);
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  pendingInstallPrompt = event;
  document.querySelector(".install-button").hidden = false;
});

async function initialize() {
  try {
    database = await openDatabase();
    data = await readStoredData() || emptyData();
    if (!Array.isArray(data.subjects)) throw new Error("Die lokalen Daten sind beschädigt.");
    data.labels ||= [];
    data.customQuizzes ||= [];
    data.reviewLog ||= [];
    const existingCardIds = new Set(allCards().map(({ card }) => card.id));
    data.customQuizzes.forEach((quiz) => {
      quiz.cardIds = (quiz.cardIds || []).filter((cardId) => existingCardIds.has(cardId));
    });
    data.customQuizzes = data.customQuizzes.filter((quiz) => quiz.cardIds.length);
    if (!data.labels.some((label) => label.id === selectedLabelId)) selectedLabelId = "";
    for (const { card } of allCards()) card.labels ||= [];
    selectedSubjectId = data.subjects[0]?.id || null;
    await saveData();
    render();
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      const reloadKey = "learnloop-sw-reloaded";
      sessionStorage.removeItem(reloadKey);
      const hadController = Boolean(navigator.serviceWorker.controller);
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        if (sessionStorage.getItem(reloadKey)) return;
        sessionStorage.setItem(reloadKey, "1");
        window.location.reload();
      });
      navigator.serviceWorker.register("./sw.js?v=16", { updateViaCache: "none" }).then((registration) => {
        registration.update();
      }).catch((error) => {
        console.error("Service Worker konnte nicht registriert werden:", error);
      });
    }
  } catch (error) {
    app.innerHTML = `<section class="empty-state"><h1>App konnte nicht gestartet werden</h1><p>${escapeHtml(error.message)}</p></section>`;
  }
}

initialize();
