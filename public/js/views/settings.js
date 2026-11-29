// Settings: profile, reviews, speech, appearance and data.

import * as store from '../lib/store.js';
import * as words from '../lib/words.js';
import { h, mount, field, select, button } from '../lib/dom.js';
import { toast, confirmDialog } from '../lib/ui.js';
import { download, pickFile, dayKey, plural, clamp, relTime } from '../lib/util.js';
import { LEVELS } from '../lib/migrate.js';
import { DEFAULT_REVIEW } from '../lib/srs.js';
import { parseWordList } from '../lib/importers.js';
import * as speech from '../lib/speech.js';
import * as ai from '../lib/ai.js';
import { accountSection } from './account.js';

export const APP_VERSION = '3.1.0';

function section(title, description, ...body) {
  return h('section', { id: `settings-${title.toLowerCase().replace(/\s+/g, '-')}` },
    h('header', null, h('h2', null, title), description ? h('p', null, description) : null),
    h('div', { class: 'body' }, body));
}

// Changes made here are stamped so the newest settings win across devices.
function setSetting(fn, topic = 'settings') {
  store.update((st) => { fn(st); st.sync.settingsM = Date.now(); }, topic);
}

function profileSection(s) {
  const name = h('input', { class: 'input', value: s.profile.name, maxlength: '60', autocomplete: 'given-name' });
  name.addEventListener('change', () => setSetting((st) => { st.profile.name = name.value.trim().slice(0, 60); }, 'profile'));
  const level = select(LEVELS.map((l) => [l, l]), s.profile.level);
  level.addEventListener('change', () => setSetting((st) => { st.profile.level = level.value; }, 'profile'));
  return section('Profile', 'Your level tunes the tutor and the words it suggests.',
    h('div', { class: 'field-row' },
      field('Name (optional)', name, 'Used in the greeting.'),
      field('French level', level, 'A1 beginner to C2 mastery.')));
}

function numberInput(value, { min, max, step = 1 }) {
  return h('input', { class: 'input', type: 'number', inputmode: 'numeric', value: String(value), min: String(min), max: String(max), step: String(step) });
}

function stepsInput(list) {
  return h('input', { class: 'input', value: list.join(' '), inputmode: 'numeric', spellcheck: 'false' });
}

function parseSteps(text) {
  const list = text.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 60 * 24 * 7);
  return list.length ? list.slice(0, 8) : null;
}

function reviewSection(s) {
  const r = s.settings.review;
  const newPerDay = numberInput(r.newPerDay, { min: 0, max: 999 });
  newPerDay.addEventListener('change', () => setSetting((st) => { st.settings.review.newPerDay = clamp(Math.round(+newPerDay.value || 0), 0, 999); }));
  const maxReviews = numberInput(r.maxReviews, { min: 1, max: 9999 });
  maxReviews.addEventListener('change', () => setSetting((st) => { st.settings.review.maxReviews = clamp(Math.round(+maxReviews.value || 1), 1, 9999); }));

  const direction = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Card direction' });
  for (const [v, label] of [['fr-en', 'French first'], ['en-fr', 'English first'], ['both', 'Both']]) {
    direction.append(h('button', { type: 'button', 'aria-pressed': String(r.direction === v), onClick: () => {
      setSetting((st) => { st.settings.review.direction = v; });
      for (const b of direction.children) b.setAttribute('aria-pressed', String(b === direction.querySelector(`[data-v="${v}"]`)));
    }, dataset: { v } }, label));
  }

  const typeAnswer = h('input', { type: 'checkbox', checked: r.typeAnswer });
  typeAnswer.addEventListener('change', () => setSetting((st) => { st.settings.review.typeAnswer = typeAnswer.checked; }));
  const autoplay = h('input', { type: 'checkbox', checked: r.autoplay });
  autoplay.addEventListener('change', () => setSetting((st) => { st.settings.review.autoplay = autoplay.checked; }));

  const learning = stepsInput(r.learningSteps);
  learning.addEventListener('change', () => {
    const v = parseSteps(learning.value);
    if (!v) { toast('Enter one or more numbers of minutes, like "1 10".', { kind: 'error' }); learning.value = store.get().settings.review.learningSteps.join(' '); return; }
    setSetting((st) => { st.settings.review.learningSteps = v; });
  });
  const relearning = stepsInput(r.relearningSteps);
  relearning.addEventListener('change', () => {
    const v = parseSteps(relearning.value);
    if (!v) { toast('Enter one or more numbers of minutes, like "10".', { kind: 'error' }); relearning.value = store.get().settings.review.relearningSteps.join(' '); return; }
    setSetting((st) => { st.settings.review.relearningSteps = v; });
  });
  const graduating = numberInput(r.graduatingInterval, { min: 1, max: 30 });
  graduating.addEventListener('change', () => setSetting((st) => { st.settings.review.graduatingInterval = clamp(Math.round(+graduating.value || 1), 1, 30); }));
  const easy = numberInput(r.easyInterval, { min: 1, max: 60 });
  easy.addEventListener('change', () => setSetting((st) => { st.settings.review.easyInterval = clamp(Math.round(+easy.value || 4), 1, 60); }));

  const restore = button('Restore defaults', { kind: 'ghost', size: 'sm', onClick: () => {
    setSetting((st) => {
      Object.assign(st.settings.review, {
        learningSteps: [...DEFAULT_REVIEW.learningSteps],
        relearningSteps: [...DEFAULT_REVIEW.relearningSteps],
        graduatingInterval: DEFAULT_REVIEW.graduatingInterval,
        easyInterval: DEFAULT_REVIEW.easyInterval,
        easyBonus: DEFAULT_REVIEW.easyBonus
      });
    });
    rerender();
  } });

  return section('Reviews', 'How many cards you see each day and how they are asked.',
    h('div', { class: 'field-row' },
      field('New cards per day', newPerDay, 'Lower this if reviews pile up.'),
      field('Maximum reviews per day', maxReviews)),
    h('div', { class: 'field' }, h('span', { class: 'label' }, 'Card direction'), direction,
      h('div', { class: 'hint' }, 'English first asks you to produce the French word, which is harder and builds speaking.')),
    h('label', { class: 'check' }, typeAnswer, 'Type the answer before revealing it'),
    h('label', { class: 'check' }, autoplay, 'Read French words aloud when a card appears'),
    h('details', null,
      h('summary', { class: 'small' }, 'Scheduling details'),
      h('div', { class: 'stack', style: { marginTop: '14px' } },
        h('div', { class: 'field-row' },
          field('Learning steps (minutes)', learning, 'Delays before a new card graduates.'),
          field('Relearning steps (minutes)', relearning, 'Delays after you forget a card.')),
        h('div', { class: 'field-row' },
          field('Graduating interval (days)', graduating),
          field('Easy interval (days)', easy)),
        h('div', null, restore))));
}

function speechSection(s) {
  if (!speech.supported) {
    return section('Pronunciation', null, h('p', { class: 'muted' }, 'This browser cannot read text aloud.'));
  }
  const voiceSelect = h('select', { class: 'input' });
  const fillVoices = () => {
    const list = speech.voicesFor('fr');
    mount(voiceSelect,
      h('option', { value: '' }, list.length ? 'Automatic' : 'No French voice installed'),
      list.map((v) => h('option', { value: v.name, selected: v.name === store.get().settings.speech.voice }, `${v.name} (${v.lang})`)));
  };
  fillVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', fillVoices, { once: true });
  voiceSelect.addEventListener('change', () => setSetting((st) => { st.settings.speech.voice = voiceSelect.value; }));

  const rate = h('input', { type: 'range', min: '0.5', max: '1.3', step: '0.05', value: String(s.settings.speech.rate), style: { width: '100%' } });
  const rateLabel = h('span', { class: 'small muted num' }, `${s.settings.speech.rate.toFixed(2)}×`);
  rate.addEventListener('input', () => { rateLabel.textContent = `${Number(rate.value).toFixed(2)}×`; });
  rate.addEventListener('change', () => setSetting((st) => { st.settings.speech.rate = Number(rate.value); }));

  return section('Pronunciation', 'Uses the voices built into your device. Quality depends on your system.',
    field('French voice', voiceSelect, 'On Windows and Android you can install more voices in the system language settings.'),
    h('div', { class: 'field' },
      h('span', { class: 'label' }, 'Speed'),
      h('div', { class: 'input-group', style: { alignItems: 'center' } }, rate, rateLabel)),
    h('div', null, button('Play a sample', { icon: 'sound', onClick: () => speech.speak('Bonjour ! Je m’appelle Frenmot. On révise un peu ?') })));
}

function assistantSection(s) {
  const providerSel = h('select', { class: 'input' },
    [['', 'None'], ...ai.PROVIDER_IDS.map((id) => [id, ai.PROVIDERS[id].name])].map(([v, l]) => h('option', { value: v, selected: v === s.settings.ai.provider }, l)));
  const panel = h('div', { class: 'stack' });
  providerSel.addEventListener('change', () => { ai.setActive(providerSel.value); drawPanel(); });

  function drawPanel() {
    const id = providerSel.value;
    if (!id) {
      mount(panel, h('p', { class: 'small muted' }, 'The tutor and the assistant buttons stay off until you choose a provider. Everything else works without one.'));
      return;
    }
    const c = ai.config(id);
    const def = c.def;
    const saved = store.get().settings.ai.providers[id] || {};
    const key = h('input', { class: 'input', type: 'password', autocomplete: 'off', spellcheck: 'false',
      placeholder: c.key ? 'Saved. Paste a new key to replace it.' : (def.keyOptional ? 'Optional for local servers' : 'Paste your API key') });
    const showKey = button('Show', { kind: 'ghost', size: 'sm', onClick: () => {
      key.type = key.type === 'password' ? 'text' : 'password';
      showKey.querySelector('span').textContent = key.type === 'password' ? 'Show' : 'Hide';
    } });
    const listId = `models-${id}`;
    const modelList = h('datalist', { id: listId });
    const model = h('input', { class: 'input', value: saved.model || '', list: listId, autocomplete: 'off', spellcheck: 'false', placeholder: def.model || 'Model name' });
    const base = h('input', { class: 'input', type: 'url', value: saved.baseUrl || '', spellcheck: 'false', placeholder: def.base || 'http://localhost:11434/v1' });
    const status = h('div', { class: 'provider-status', 'aria-live': 'polite' });
    const setStatus = (text, ok) => { status.textContent = text; status.className = `provider-status ${ok === true ? 'ok' : ok === false ? 'bad' : ''}`; };

    const save = () => {
      const patch = { model: model.value, baseUrl: base.value };
      const typedKey = key.value.trim();
      if (typedKey) patch.key = typedKey;
      ai.saveProvider(id, patch);
      ai.setActive(id);
      key.value = '';
      if (typedKey) key.placeholder = 'Saved. Paste a new key to replace it.';
    };

    const loadModels = button('Load models', { size: 'sm', icon: 'refresh', onClick: async () => {
      setStatus('Asking the provider for its models…');
      try {
        const list = await ai.listModels(id, { key: key.value.trim() || c.key, base: base.value.trim() || c.base });
        mount(modelList, list.map((m) => h('option', { value: m })));
        setStatus(list.length ? `${plural(list.length, 'model')} available. Click the model field to pick one.` : 'The provider returned no models.', true);
      } catch (err) {
        setStatus(err.message, false);
      }
    } });

    mount(panel,
      def.custom ? h('p', { class: 'small muted' }, 'Any server that speaks the OpenAI chat format: Ollama (http://localhost:11434/v1, started with OLLAMA_ORIGINS set to this site), LM Studio, or your own proxy.') : null,
      h('div', { class: 'field' },
        h('label', { class: 'label', for: `key-${id}` }, def.custom ? 'API key (optional)' : 'API key'),
        h('div', { class: 'input-group' }, Object.assign(key, { id: `key-${id}` }), showKey),
        def.keyUrl ? h('div', { class: 'hint' }, h('a', { href: def.keyUrl, target: '_blank', rel: 'noopener noreferrer' }, `Get a ${def.name} key`), '. Set a spending limit on it.') : null),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: `model-${id}` }, 'Model'),
        h('div', { class: 'input-group' }, Object.assign(model, { id: `model-${id}` }), loadModels),
        modelList,
        h('div', { class: 'hint' }, def.model ? `Leave empty to use ${def.model}.` : 'Required.')),
      def.custom
        ? field('Server URL', base, 'The address that ends before /chat/completions.')
        : h('details', null, h('summary', { class: 'small' }, 'Different server URL'),
            h('div', { style: { marginTop: '10px' } }, field('Server URL', base, `Default: ${def.base}`))),
      h('div', { class: 'cluster' },
        button('Save', { kind: 'primary', onClick: () => { save(); setStatus('Saved.', true); drawPanel(); } }),
        button('Save and test', { onClick: async () => {
          save();
          setStatus('Sending a short test message…');
          try {
            const reply = await ai.testConnection(id);
            setStatus(`Connected. The model replied "${reply}".`, true);
          } catch (err) {
            setStatus(err.message, false);
          }
        } }),
        c.key ? button('Remove key', { kind: 'danger', onClick: () => {
          ai.saveProvider(id, { key: '' });
          if (store.get().settings.ai.provider === id && !def.keyOptional) ai.setActive('');
          toast(`${def.name} key removed.`);
          rerender();
        } }) : null),
      status);
  }
  drawPanel();

  return section('Assistant', 'Optional. Powers the tutor, word details and the reader buttons. Requests go from this browser straight to the provider you choose, using your key.',
    field('Provider', providerSel),
    panel,
    h('p', { class: 'small muted' }, 'Keys are stored in this browser, obfuscated but not encrypted. Anyone with access to this browser profile could read them.'));
}

function appearanceSection(s) {
  const seg = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Theme' });
  for (const [v, label] of [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']]) {
    seg.append(h('button', { type: 'button', 'aria-pressed': String(s.settings.theme === v), onClick: () => {
      setSetting((st) => { st.settings.theme = v; });
      for (const b of seg.children) b.setAttribute('aria-pressed', String(b.textContent === label));
    } }, label));
  }
  return section('Appearance', null, h('div', { class: 'field' }, h('span', { class: 'label' }, 'Theme'), seg));
}

function formatBytes(n) {
  if (n == null) return 'unknown';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

async function importFile() {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  let data;
  let text;
  try {
    text = await file.text();
    data = JSON.parse(text);
  } catch {
    toast('That file is not valid JSON.', { kind: 'error' });
    return;
  }
  let parsed;
  try {
    parsed = store.classifyImport(data);
  } catch (err) {
    toast(err.message, { kind: 'error' });
    return;
  }
  if (parsed.kind === 'words') {
    const { words: rows } = parseWordList(text, { keepProgress: true });
    const { added, skipped } = words.addMany(rows, { origin: 'import', keepProgress: true });
    toast(`Added ${plural(added, 'word')}${skipped ? `, skipped ${skipped} already in your list or empty` : ''}.`);
    return;
  }
  const s = store.get();
  const ok = await confirmDialog({
    title: 'Replace everything with this backup?',
    message: `Your current ${plural(s.words.length, 'word')}, progress, texts and settings will be replaced by the contents of ${file.name}. Export a backup first if you might want them back.`,
    confirm: 'Replace',
    danger: true
  });
  if (!ok) return;
  try {
    await store.restore(parsed);
    toast(`Restored ${plural(store.get().words.length, 'word')} from ${file.name}.`);
  } catch (err) {
    toast(err.message, { kind: 'error' });
  }
}

async function exportBackup() {
  const data = await store.exportBackup();
  download(`frenmot-backup-${dayKey()}.json`, JSON.stringify(data));
  store.update((st) => { st.meta.lastBackupAt = Date.now(); }, 'meta');
  toast('Backup downloaded.');
}

function dataSection(s) {
  const info = h('dl', { class: 'kv' },
    h('dt', null, 'Words'), h('dd', null, String(s.words.length)),
    h('dt', null, 'Texts'), h('dd', null, String(s.docs.length)),
    h('dt', null, 'Last backup'), h('dd', null, s.meta.lastBackupAt ? relTime(s.meta.lastBackupAt) : 'never'),
    h('dt', null, 'Storage used'), h('dd', { id: 'storage-used' }, 'checking'),
    h('dt', null, 'Protected from cleanup'), h('dd', { id: 'storage-persist' }, 'checking'));

  store.storageEstimate().then((est) => {
    const used = document.getElementById('storage-used');
    const persist = document.getElementById('storage-persist');
    if (used) used.textContent = est.usage == null ? 'unknown' : `${formatBytes(est.usage)}${est.quota ? ` of ${formatBytes(est.quota)}` : ''}`;
    if (persist) {
      if (est.persisted) persist.textContent = 'yes';
      else mount(persist, 'no ', h('button', { class: 'link-btn', type: 'button', onClick: async () => {
        const ok = await store.requestPersistence();
        toast(ok ? 'The browser will keep Frenmot data when it frees up space.' : 'The browser declined. Installing the app or bookmarking the site usually helps.');
        rerender();
      } }, 'ask the browser'));
    }
  });

  const reset = button('Delete all data', { kind: 'danger', icon: 'trash', onClick: async () => {
    const ok = await confirmDialog({
      title: 'Delete all data?',
      message: `This removes ${plural(s.words.length, 'word')}, all review history, texts, chat history, settings and saved API keys from this browser. It cannot be undone.${s.sync.uid ? ' This browser is also signed out; the copy in your account is kept. To delete that too, use Delete account under Account.' : ''}`,
      confirm: 'Delete everything',
      danger: true
    });
    if (!ok) return;
    await store.reset();
    toast('All data deleted.');
  } });

  return section('Data', s.sync.uid
    ? 'Stored in this browser and synced to your account. Texts and chat stay here only, so keep a backup.'
    : 'Everything is stored in this browser only. Clearing site data deletes it, so keep a backup.',
    info,
    !store.healthy() ? h('div', { class: 'notice error' }, h('p', null, 'The last save failed. Export a backup now and free up space in your browser.')) : null,
    h('div', { class: 'cluster' },
      button('Export backup', { kind: 'primary', icon: 'download', onClick: exportBackup }),
      button('Import backup or word list', { icon: 'upload', onClick: importFile })),
    h('p', { class: 'small muted' }, 'Backups include words, progress, texts, chat, settings and API keys. Treat the file like a password.'),
    h('div', null, reset));
}

function aboutSection() {
  return section('About', null,
    h('p', { class: 'small' }, `Frenmot ${APP_VERSION}. Free and open source under the MIT licence.`),
    h('div', { class: 'cluster small' },
      h('a', { href: 'https://github.com/JustinDCosta/Frenmot', target: '_blank', rel: 'noopener' }, 'Source code'),
      h('a', { href: 'privacy.html', target: '_blank' }, 'Privacy'),
      h('a', { href: 'tos.html', target: '_blank' }, 'Terms')));
}

let rootEl = null;
let offAccount = null;
function rerender() {
  if (rootEl) draw(rootEl);
}

function draw(root) {
  const s = store.get();
  offAccount?.();
  const [account, off] = accountSection();
  offAccount = off;
  mount(root, h('div', { class: 'page' },
    h('header', { class: 'page-head' }, h('div', null, h('h1', null, 'Settings'))),
    h('div', { class: 'settings' },
      account,
      profileSection(s),
      reviewSection(s),
      speechSection(s),
      assistantSection(s),
      appearanceSection(s),
      dataSection(s),
      aboutSection())));
}

export function render(root, params = {}) {
  rootEl = root;
  draw(root);
  if (params.section) {
    history.replaceState(null, '', '#/settings');
    requestAnimationFrame(() => document.getElementById(`settings-${params.section}`)?.scrollIntoView({ block: 'start' }));
  }
  const off = store.on('*', (detail) => { if (detail?.reset) draw(root); });
  return () => { off(); offAccount?.(); offAccount = null; rootEl = null; };
}
