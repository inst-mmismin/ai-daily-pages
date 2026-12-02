import { stateStore, watchState } from './state-store.js';
import { renderPushSettings } from './push-settings.js';

const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const news = JSON.parse($('seed').textContent);
const mustReadByDay = JSON.parse($('mustReadSeed')?.textContent ?? '{}');
const archiveDays = new Set(news.map(item => item.day));
const briefingDays = Object.keys(mustReadByDay).filter(day => mustReadByDay[day].length);
const days = [...new Set([...archiveDays, ...briefingDays])].sort().reverse();
const sampleDay = '2026-11-30';
const rank = { S: 0, A: 1, B: 2 };
const rankName = { S: '필독', A: '주요', B: '참고' };
const accessLabel = { paywalled: '유료 구독 필요', blocked: '접근 제한', unconfirmed: '접근 미확인' };
const key = item => `${item.day}:${item.id}`;
const articleId = item => `n-${item.day}-${item.id}`;
const newsByKey = new Map(news.map(item => [key(item), item]));
const privateSources = item => item.sources ?? [];
let state = stateStore.load();
let memoryOnly = false;
let currentDay = dayFromURL();
let view = 'all';
let category = 'all';
let toastTimer;

function dayFromURL() {
  const requested = new URL(location.href).searchParams.get('day');
  return days.includes(requested) ? requested : (days[0] ?? '');
}

function selectDay(day) {
  currentDay = day;
  $('day').value = day;
  category = 'all';
  view = !archiveDays.has(day) && briefingDays.includes(day) ? 'top' : 'all';
  $('priority').value = view === 'top' ? 'S' : 'all';
  const anchor = location.hash.slice(1);
  if (anchor) $('search').value = '';
  render();
  const target = /^n-\d+$/.test(anchor) ? `n-${day}-${anchor.slice(2)}` : anchor;
  $(target)?.scrollIntoView();
}

function toast(message) {
  $('toast').textContent = message;
  $('toast').style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').style.display = 'none'; }, 2500);
}

function setFlag(item, type) {
  if (!memoryOnly) state = stateStore.load();
  const newsKey = key(item);
  if (state[type][newsKey]) delete state[type][newsKey];
  else state[type][newsKey] = true;
  memoryOnly = !stateStore.save(state);
  render();
  $(articleId(item))?.querySelector(`[data-act="${type}"]`)?.focus();
  if (memoryOnly) toast('이 브라우저에서 저장할 수 없습니다 · 현재 화면에만 반영됨');
}

function formatDay(day) {
  if (!day) return 'AI 뉴스';
  const [year, month, date] = day.split('-');
  const yearPrefix = days.some(other => !other.startsWith(year)) ? `${year}년 ` : '';
  return `${yearPrefix}${Number(month)}월 ${Number(date)}일 AI 뉴스`;
}

function safeURL(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function publicationDate(item) {
  if (item.publicationVerified === false) return '';
  return item.published?.match(/^\d{4}-\d{2}-\d{2}(?=$|[T\s])/)?.[0] ?? '';
}

function sourcesFor(item) {
  const primary = safeURL(item.url);
  const label = item.linkStatus === 'carried' ? '기존 원문 주소 · 미재검증' :
    item.day === sampleDay && !item.verified ? '원문 주소 · 사실 재검증 필요' : '공개 원문';
  const direct = item.linkStatus === 'related' || item.linkStatus === 'missing' ? [] : [primary];
  const candidates = [...new Set([...direct, ...(item.sourceUrls ?? []).map(safeURL)])].filter(Boolean);
  const links = candidates.map((url, index) => ({ url, label: index === 0 ? label : '추가 공개 원문' }));
  if (primary && item.linkStatus === 'related') links.push({ url: primary, label: '관련 자료 · 최초 원문 아님' });
  if (!candidates.length) {
    const query = [item.title, publicationDate(item)].filter(Boolean).join(' ');
    links.push({ url: `https://www.google.com/search?q=${encodeURIComponent(query)}`, label: '기사 검색 (원문 아님)', search: true });
  }
  return { links, direct: candidates.length > 0 };
}

function shareText(item) {
  const bullets = item.summary.map(text => `• ${text}`).join('\n');
  const insight = item.insight ? `\n\n💡 ${item.insight}` : '';
  const sample = item.day === sampleDay && !item.verified ? '\n(기존 뉴스 요약 · 전체 사실 재검증 전)' : '';
  const links = sourcesFor(item).links.map(({ label, url }) => `${label}: ${url}`).join('\n');
  return `📰 ${item.title}\n\n${bullets}${insight}\n\n${links}${sample}`;
}

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const input = document.createElement('textarea');
  input.value = text;
  input.setAttribute('readonly', '');
  input.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
  document.body.append(input);
  try {
    input.select();
    input.setSelectionRange(0, input.value.length);
    return Boolean(document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    input.remove();
    previousFocus?.focus();
  }
}

async function copy(item) {
  const text = shareText(item);
  let copied = false;
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = legacyCopy(text);
    }
  } else {
    copied = legacyCopy(text);
  }
  toast(copied ? '카톡용 뉴스 복사 완료' : '복사 실패 · 브라우저의 클립보드 권한을 확인하세요');
  return copied;
}

async function share(item) {
  const payload = { title: item.title, text: shareText(item) };
  if (navigator.share && (!navigator.canShare || navigator.canShare(payload))) {
    try {
      await navigator.share(payload);
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  await copy(item);
}

function receivedAt(item) {
  return privateSources(item).map(source => source.received ?? '').sort().at(-1) ?? '';
}

function matchesSearch(item, query) {
  const searchable = [item.title, item.category, ...item.summary, item.insight, ...privateSources(item).map(source => source.subject)];
  return !query || searchable.join(' ').toLocaleLowerCase('ko').includes(query);
}

function compareItems(left, right, priorityFor) {
  const order = $('sort').value;
  let difference = 0;
  if (order === 'priority') {
    difference = rank[priorityFor(left)] - rank[priorityFor(right)] || (right.coverageCount ?? 0) - (left.coverageCount ?? 0);
  }
  if (order === 'published') difference = publicationDate(right).localeCompare(publicationDate(left));
  if (order === 'received') difference = receivedAt(right).localeCompare(receivedAt(left));
  if (order === 'source') difference = Number(sourcesFor(right).direct) - Number(sourcesFor(left).direct);
  return difference || left.id - right.id;
}

function article(item, priority, recommendation) {
  const read = Boolean(state.read[key(item)]);
  const saved = Boolean(state.saved[key(item)]);
  const sources = privateSources(item);
  const links = sourcesFor(item).links.map(({ url, label, search }) => {
    const host = search ? '' : `${new URL(url).hostname.replace(/^www\./, '')} · `;
    return `<a class="source-link${search ? ' missing' : ''}" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(host + label)} ↗</a>`;
  }).join('');
  const status = accessLabel[item.accessStatus];
  const related = (recommendation?.relatedNewsKeys ?? [])
    .map(newsKey => newsByKey.get(newsKey))
    .filter(row => row && row !== item)
    .map(row => `<a href="?day=${escapeHTML(row.day)}#${escapeHTML(articleId(row))}" data-article-link>${escapeHTML(row.title)}</a>`)
    .join('');
  return `
    <article class="news${read ? ' read' : ''}" id="${escapeHTML(articleId(item))}" data-news-key="${escapeHTML(key(item))}">
      <div class="meta">
        <span class="rank ${escapeHTML(priority)}">${escapeHTML(priority)} · ${rankName[priority]}</span>
        ${recommendation ? `<span class="coverage-count">뉴스레터 ${escapeHTML(recommendation.publisherCount)}곳</span>` : ''}
        <span class="category-name">${escapeHTML(item.category)}</span>
        ${item.day !== currentDay ? `<span>보관일 ${escapeHTML(item.day)}</span>` : ''}
        <span class="date-meta">${escapeHTML(item.published || '발표일 확인 불가')}</span>
      </div>
      <h3 class="news-title">${escapeHTML(item.title)}</h3>
      <ul class="summary">${item.summary.map(text => `<li>${escapeHTML(text)}</li>`).join('')}</ul>
      ${item.insight ? `<div class="insight"><strong>인사이트</strong><span>${escapeHTML(item.insight)}</span></div>` : ''}
      ${related ? `<div class="coverage-related"><span>같은 주제의 기사</span>${related}</div>` : ''}
      <div class="source-row">${links}${status ? `<span class="source-state">${status}</span>` : ''}</div>
      <div class="actions">
        <button data-act="copy" class="copy">카톡용 복사</button>
        <button data-act="share">공유</button>
        <button data-act="saved" class="${saved ? 'on' : ''}" aria-pressed="${saved}">${saved ? '★ 저장됨' : '☆ 저장'}</button>
        <button data-act="read" class="${read ? 'on' : ''}" aria-pressed="${read}">${read ? '✓ 읽음' : '읽음 표시'}</button>
      </div>
      ${sources.length ? `<details class="mail-sources">
        <summary>원본 메일 정보 (${sources.length}통)</summary>
        ${sources.map(source => `<dl class="mail-source">
          <dt>메일 제목</dt><dd>${escapeHTML(source.subject)}</dd>
          <dt>수신 시각</dt><dd>${escapeHTML(source.received)} KST</dd>
        </dl>`).join('')}
      </details>` : ''}
    </article>`;
}

function render() {
  const base = news.filter(item => item.day === currentDay);
  const ranked = Object.hasOwn(mustReadByDay, currentDay);
  const recommendations = new Map((mustReadByDay[currentDay] ?? []).map(entry => [entry.newsKey, entry]));
  const top = ranked ? [...recommendations.keys()].map(newsKey => newsByKey.get(newsKey)).filter(Boolean)
    : base.filter(item => item.priority === 'S');
  const priorityFor = item => {
    if (recommendations.has(key(item))) return 'S';
    if (ranked && item.priority === 'S') return 'A';
    return item.priority;
  };
  const priority = $('priority').value;
  const showTop = view === 'top' || priority === 'S';
  const listBase = showTop ? top : base;
  $('sort').disabled = ranked && showTop;
  const topRead = top.filter(item => state.read[key(item)]).length;
  const directCount = base.filter(item => sourcesFor(item).direct).length;
  const cards = [
    ['all', '전체 뉴스', base.length],
    ['top', '필독', top.length],
    ['unread', '안 읽은 뉴스', base.filter(item => !state.read[key(item)]).length],
    ['saved', '북마크', base.filter(item => state.saved[key(item)]).length],
  ];
  $('stats').innerHTML = cards.map(([value, label, count]) => `<button class="stat ${view === value ? 'selected' : ''}" data-view="${value}" aria-pressed="${view === value}"><small>${label}</small><strong>${count}</strong></button>`).join('');
  const categoryBase = ranked && showTop ? listBase : base;
  const categories = [...new Set(categoryBase.map(item => item.category))];
  if (category !== 'all' && !categories.includes(category)) category = 'all';
  const categoryOptions = [['all', '전체 분야', categoryBase.length], ...categories.map(name => [name, name, categoryBase.filter(item => item.category === name).length])];
  $('cats').innerHTML = categoryOptions.map(([value, label, count]) => `<button class="cat ${category === value ? 'active' : ''}" data-cat="${escapeHTML(value)}" aria-pressed="${category === value}"><span>${escapeHTML(label)}</span><span>${count}</span></button>`).join('');
  $('catMobile').innerHTML = categoryOptions.map(([value, label]) => `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`).join('');
  $('catMobile').value = category;
  $('goal').textContent = `${topRead} / ${top.length}건 읽음`;
  $('bar').style.width = `${top.length ? topRead / top.length * 100 : 0}%`;
  $('sourceStats').textContent = `원문 주소 ${directCount}건 · 원문 미확인 ${base.length - directCount}건`;
  const query = $('search').value.trim().toLocaleLowerCase('ko');
  const items = listBase.filter(item =>
    (category === 'all' || item.category === category) &&
    (priority === 'all' || priorityFor(item) === priority) &&
    (view === 'all' || view === 'top' ||
      view === 'unread' && !state.read[key(item)] || view === 'saved' && state.saved[key(item)]) &&
    matchesSearch(item, query)
  );
  if (!(ranked && showTop)) items.sort((left, right) => compareItems(left, right, priorityFor));
  const selectedView = cards.find(([value]) => value === view)[1];
  $('sectionTitle').textContent = category === 'all' ? selectedView : `${selectedView} · ${category}`;
  $('count').textContent = `${items.length}건`;
  $('dateTitle').textContent = formatDay(currentDay);
  $('notice').hidden = currentDay !== sampleDay || base.every(item => item.verified);
  $('list').classList.toggle('compact', $('compact').checked);
  const emptyMessage = currentDay ? '조건에 해당하는 뉴스가 없습니다.' : '게시된 뉴스가 없습니다.';
  $('list').innerHTML = items.length
    ? items.map(item => article(item, priorityFor(item), recommendations.get(key(item)))).join('')
    : `<div class="empty">${emptyMessage}</div>`;
}

$('stats').addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  view = button.dataset.view;
  $('priority').value = view === 'top' && Object.hasOwn(mustReadByDay, currentDay) ? 'S' : 'all';
  render();
  $('stats').querySelector('[aria-pressed="true"]').focus();
});
$('cats').addEventListener('click', event => {
  const button = event.target.closest('[data-cat]');
  if (!button) return;
  category = button.dataset.cat;
  render();
  $('cats').querySelector('[aria-pressed="true"]').focus();
});
$('catMobile').addEventListener('change', event => { category = event.target.value; render(); });
$('search').addEventListener('input', render);
$('priority').addEventListener('change', () => {
  if ($('priority').value === 'S' && Object.hasOwn(mustReadByDay, currentDay)) view = 'top';
  else if (view === 'top' && $('priority').value !== 'S') view = 'all';
  render();
});
for (const id of ['sort', 'compact']) $(id).addEventListener('change', render);
$('list').addEventListener('click', event => {
  const link = event.target.closest('a[data-article-link]');
  if (link && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    history.pushState(null, '', link.href);
    selectDay(dayFromURL());
    return;
  }
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const item = newsByKey.get(button.closest('[data-news-key]')?.dataset.newsKey);
  if (!item) return;
  if (button.dataset.act === 'copy') void copy(item);
  else if (button.dataset.act === 'share') void share(item);
  else setFlag(item, button.dataset.act);
});
$('day').addEventListener('change', event => {
  const url = new URL(location.href);
  url.searchParams.set('day', event.target.value);
  url.hash = '';
  history.pushState(null, '', url);
  selectDay(event.target.value);
});
window.addEventListener('popstate', () => selectDay(dayFromURL()));
watchState(next => {
  if (memoryOnly) return;
  state = next;
  render();
});

$('settings').addEventListener('click', () => {
  renderPushSettings($('dialogContent'));
  $('dialog').showModal();
});
$('syncSettings').addEventListener('click', () => {
  $('dialogContent').innerHTML = `<h2 id="dialogTitle">기기 간 동기화</h2>
    <p>읽음과 북마크는 이 브라우저에 저장됩니다.</p>
    <button disabled>로그인 · 연동 예정</button> <button disabled>동기화 · 연동 예정</button>`;
  $('dialog').showModal();
});

$('day').innerHTML = days.map(day => `<option value="${day}">${day}</option>`).join('');
$('day').hidden = !days.length;
if (news.some(item => privateSources(item).length)) $('sort').add(new Option('최근 수신순', 'received'));
selectDay(currentDay);
