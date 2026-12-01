const workerURL = new URL('./sw.js', import.meta.url);
const scope = new URL('./', workerURL).href;
const keyStorage = 'ai-daily-push-application-key';
const filename = 'ai-daily-push-subscription.json';

function encodeKey(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeKey(value) {
  const code = value.trim();
  if (!/^[\w-]{87}$/.test(code)) return null;
  const binary = atob(code.replaceAll('-', '+').replaceAll('_', '/') + '=');
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return bytes.length === 65 && bytes[0] === 4 && encodeKey(bytes) === code ? bytes : null;
}

function savedKey() {
  try {
    const value = localStorage.getItem(keyStorage) || '';
    return decodeKey(value) ? value : '';
  } catch {
    return '';
  }
}

function subscriptionKey(subscription) {
  const key = subscription?.options?.applicationServerKey;
  if (!key) return '';
  const code = encodeKey(new Uint8Array(key));
  return decodeKey(code) ? code : '';
}

function rememberKey(code) {
  try {
    localStorage.setItem(keyStorage, code);
  } catch {
    // The open settings panel can still export this subscription.
  }
}

function iOSBrowserTab() {
  const mobileApple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return mobileApple && navigator.standalone !== true && !matchMedia('(display-mode: standalone)').matches;
}

function supportsPush() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window && 'PushManager' in window;
}

async function activeRegistration() {
  const registration = await navigator.serviceWorker.register(workerURL, { scope });
  if (registration.scope !== scope) throw new Error('Unexpected service worker scope');
  if (registration.active?.state !== 'activated') {
    const worker = registration.installing || registration.waiting || registration.active;
    if (!worker) throw new Error('Service worker unavailable');
    await new Promise((resolve, reject) => {
      const check = () => {
        if (worker.state === 'activated' || worker.state === 'redundant') {
          worker.removeEventListener('statechange', check);
          if (worker.state === 'activated') resolve();
          else reject(new Error('Service worker activation failed'));
        }
      };
      worker.addEventListener('statechange', check);
      check();
    });
  }
  return registration;
}

function exportFile(subscription, applicationServerKey) {
  if (!decodeKey(applicationServerKey)) throw new Error('Missing pairing key');
  const data = subscription.toJSON();
  const endpoint = new URL(data.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      !data.keys?.p256dh || !data.keys?.auth) throw new Error('Invalid push subscription');
  return new File([JSON.stringify({ version: 1, applicationServerKey, subscription: data }, null, 2) + '\n'],
    filename, { type: 'application/json' });
}

function download(file) {
  const link = document.createElement('a');
  const objectURL = URL.createObjectURL(file);
  link.href = objectURL;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectURL), 30000);
}

export function renderPushSettings(container) {
  container.innerHTML = `<h2 id="dialogTitle">알림 설정</h2>
    <p>새 AI 뉴스가 게시되면 해당 날짜로 열리는 알림을 받을 수 있습니다.</p>
    <p>아이폰에서는 Safari의 공유 메뉴에서 홈 화면에 추가한 뒤, 홈 화면에서 AI Daily를 열어 주세요.</p>
    <div class="push-pairing" hidden>
      <label for="push-key">Mac 연결 코드</label>
      <input id="push-key" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" />
    </div>
    <div class="push-actions">
      <button type="button" class="primary" data-subscribe disabled>알림 허용</button>
      <button type="button" data-retry hidden>다시 확인</button>
    </div>
    <p role="status" data-push-status></p>
    <div class="push-transfer" hidden>
      <p>구독 파일을 본인의 Mac으로 보내고 Mac에서 가져와야 알림을 받을 수 있습니다. 파일은 본인만 보관해 주세요.</p>
      <div class="push-actions">
        <button type="button" data-share>AirDrop으로 보내기</button>
        <button type="button" data-download>파일 다운로드</button>
        <button type="button" data-unsubscribe>이 기기 구독 해제</button>
      </div>
    </div>`;
  const pairing = container.querySelector('.push-pairing');
  const input = container.querySelector('#push-key');
  const enable = container.querySelector('[data-subscribe]');
  const retry = container.querySelector('[data-retry]');
  const transfer = container.querySelector('.push-transfer');
  const share = container.querySelector('[data-share]');
  const save = container.querySelector('[data-download]');
  const unsubscribe = container.querySelector('[data-unsubscribe]');
  const status = container.querySelector('[data-push-status]');
  const setStatus = message => { status.textContent = message; };
  let registration;
  let subscription;
  let pairedKey = '';
  let busy = false;
  input.value = savedKey();

  function updateControls() {
    enable.disabled = busy || !registration || Notification.permission === 'denied';
    transfer.hidden = !subscription;
    share.disabled = save.disabled = busy || !pairedKey || Notification.permission === 'denied';
    unsubscribe.disabled = busy;
  }

  function statusForDevice() {
    if (Notification.permission === 'denied') {
      return '이 기기의 알림이 차단되어 있습니다. 시스템 또는 브라우저 알림 설정에서 허용한 뒤 다시 열어 주세요.';
    }
    if (subscription) {
      return pairedKey
        ? '이 기기에 구독이 있습니다. Mac에서 가져왔는지는 이 화면에서 확인할 수 없습니다.'
        : '이 기기에 구독이 있습니다. Mac 연결 코드를 다시 입력하고 알림 허용을 눌러 주세요.';
    }
    return Notification.permission === 'granted'
      ? '이 기기의 알림은 허용되어 있습니다. Mac 연결 코드를 입력해 구독을 시작해 주세요.'
      : 'Mac 연결 코드를 입력하고 알림 허용을 눌러 주세요.';
  }

  async function prepare() {
    retry.hidden = true;
    registration = undefined;
    updateControls();
    setStatus('이 기기의 알림 상태를 확인하고 있습니다.');
    try {
      const active = await activeRegistration();
      subscription = await active.pushManager.getSubscription();
      pairedKey = subscriptionKey(subscription) || (subscription ? savedKey() : '');
      if (pairedKey) input.value = pairedKey;
      registration = active;
      setStatus(statusForDevice());
    } catch {
      retry.hidden = false;
      setStatus('이 기기의 알림 상태를 확인하지 못했습니다. 다시 확인해 주세요.');
    }
    updateControls();
  }

  if (iOSBrowserTab()) {
    setStatus('홈 화면에서 AI Daily를 연 뒤 알림을 허용할 수 있습니다.');
    return;
  }
  if (!supportsPush()) {
    setStatus('현재 환경에서 웹 푸시를 사용할 수 없습니다. HTTPS 사이트와 지원 브라우저를 사용해 주세요.');
    return;
  }

  pairing.hidden = false;
  retry.addEventListener('click', () => void prepare());
  enable.addEventListener('click', async () => {
    const applicationServerKey = decodeKey(input.value);
    if (!applicationServerKey) {
      setStatus('Mac에 표시된 연결 코드 전체를 붙여넣어 주세요.');
      input.focus();
      return;
    }
    const code = encodeKey(applicationServerKey);
    if (subscription && pairedKey && code !== pairedKey) {
      setStatus('기존 구독의 연결 코드와 다릅니다. 이 기기에서 기존 구독을 해제한 뒤 다시 시도해 주세요.');
      return;
    }
    busy = true;
    updateControls();
    try {
      // Starting subscribe from this click preserves the permission gesture on iOS.
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      pairedKey = code;
      rememberKey(code);
      setStatus(statusForDevice());
    } catch {
      setStatus(Notification.permission === 'denied' ? statusForDevice() :
        '구독을 만들지 못했습니다. Mac 연결 코드와 연결 상태를 확인한 뒤 다시 시도해 주세요.');
    } finally {
      busy = false;
      updateControls();
    }
  });

  function downloadSubscription(file = exportFile(subscription, pairedKey)) {
    download(file);
    setStatus('구독 파일 다운로드를 요청했습니다. 저장된 파일을 Mac으로 보내 가져와 주세요.');
  }

  save.addEventListener('click', () => {
    try {
      downloadSubscription();
    } catch {
      setStatus('구독 파일을 만들지 못했습니다. 알림 허용을 다시 시도해 주세요.');
    }
  });
  share.addEventListener('click', async () => {
    try {
      const file = exportFile(subscription, pairedKey);
      const payload = { files: [file] };
      if (navigator.share && navigator.canShare?.(payload)) {
        try {
          await navigator.share(payload);
          setStatus('공유를 마쳤습니다. Mac에서 파일을 받은 뒤 가져오기를 완료해 주세요.');
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
      }
      downloadSubscription(file);
    } catch {
      setStatus('구독 파일을 만들지 못했습니다. 알림 허용을 다시 시도해 주세요.');
    }
  });
  unsubscribe.addEventListener('click', async () => {
    busy = true;
    updateControls();
    try {
      await subscription.unsubscribe();
      subscription = await registration.pushManager.getSubscription();
      if (subscription) throw new Error('Subscription still exists');
      pairedKey = '';
      setStatus('이 기기의 구독을 해제했습니다. Mac에 가져온 구독 파일은 Mac에서 따로 정리해 주세요.');
    } catch {
      setStatus('이 기기의 구독 해제를 확인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      busy = false;
      updateControls();
    }
  });
  void prepare();
}
