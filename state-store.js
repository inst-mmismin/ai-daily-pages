const storageKey = 'ai-daily-state-v1';

function flags(value) {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([, flag]) => flag === true));
}

export const stateStore = {
  mode: 'local',

  load() {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey));
      return { read: flags(stored?.read), saved: flags(stored?.saved) };
    } catch {
      return { read: {}, saved: {} };
    }
  },

  save(state) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  },
};

export function watchState(onChange) {
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) onChange(stateStore.load());
  });
}
