// Settings › Account: sign in with Google or email to sync across devices.

import * as account from '../lib/account.js';
import { h, mount, field, button } from '../lib/dom.js';
import { toast, confirmDialog } from '../lib/ui.js';
import { relTime } from '../lib/util.js';

const SYNCED = 'Synced: words, review progress, activity history, profile, and review and practice settings. Stays on this device: API keys, tutor chat, texts and the speech voice.';

function syncLine(st) {
  if (st.syncing) return 'Syncing…';
  if (st.error) return st.error;
  return st.lastSync ? `Last synced ${relTime(st.lastSync)}.` : 'Not synced yet.';
}

function signedIn(st) {
  const del = button('Delete account', { kind: 'danger', icon: 'trash', onClick: async () => {
    const ok = await confirmDialog({
      title: 'Delete your account?',
      message: 'This deletes the synced copy of your words and progress and removes your sign-in. The words on this device stay, and other signed-in devices keep their own copy until you clear them. It cannot be undone.',
      confirm: 'Delete account',
      danger: true
    });
    if (!ok) return;
    try {
      if (await account.deleteAccount()) toast('Account deleted. Your words are still on this device.');
    } catch { /* message shown in the section */ }
  } });

  return [
    h('div', { class: 'account-row' },
      h('span', { class: 'avatar', 'aria-hidden': 'true' }, (st.email || '?').slice(0, 1).toUpperCase()),
      h('div', null,
        h('div', { class: 'account-email' }, st.email),
        h('div', { class: `small ${st.error ? 'bad' : 'muted'}`, 'aria-live': 'polite' }, syncLine(st)))),
    h('div', { class: 'cluster' },
      button('Sync now', { icon: 'refresh', onClick: () => account.syncNow() }),
      button('Sign out', { kind: 'ghost', onClick: async () => {
        try {
          await account.signOut();
          toast('Signed out. Your words stay on this device.');
        } catch { /* shown below */ }
      } })),
    h('p', { class: 'small muted' }, SYNCED),
    h('details', null,
      h('summary', { class: 'small' }, 'Delete account'),
      h('div', { class: 'stack', style: { marginTop: '12px' } },
        h('p', { class: 'small muted' }, 'Removes the synced copy and your sign-in. Export a backup first if you might want your data elsewhere.'),
        h('div', null, del)))
  ];
}

function signedOut(st) {
  const status = h('div', { class: 'provider-status', 'aria-live': 'polite' }, st.error || '');
  if (st.error) status.classList.add('bad');
  const say = (text, ok) => { status.textContent = text; status.className = `provider-status ${ok === true ? 'ok' : ok === false ? 'bad' : ''}`; };

  const email = h('input', { class: 'input', type: 'email', name: 'email', autocomplete: 'username', inputmode: 'email', spellcheck: 'false', required: true });
  const password = h('input', { class: 'input', type: 'password', name: 'password', autocomplete: 'current-password', minlength: '8', required: true });

  const busy = (on) => { for (const b of form.querySelectorAll('button')) b.disabled = on; };
  const attempt = async (fn, pending) => {
    say(pending);
    busy(true);
    try {
      await fn();
      say('');
    } catch (err) {
      say(err.message, false);
    } finally {
      busy(false);
    }
  };

  const form = h('form', { class: 'stack', novalidate: true },
    h('div', { class: 'field-row' },
      field('Email', email),
      field('Password', password)),
    h('div', { class: 'cluster' },
      button('Sign in', { kind: 'primary', type: 'submit' }),
      button('Create account', { onClick: () => {
        if (!email.value.trim()) { say('Enter your email address.', false); email.focus(); return; }
        if (password.value.length < 8) { say('Choose a password of at least 8 characters.', false); password.focus(); return; }
        password.autocomplete = 'new-password';
        attempt(() => account.createAccount(email.value.trim(), password.value), 'Creating your account…');
      } }),
      h('button', { class: 'link-btn small', type: 'button', onClick: () => {
        if (!email.value.trim()) { say('Enter your email address first, then choose “Forgot password”.', false); email.focus(); return; }
        attempt(async () => {
          await account.resetPassword(email.value.trim());
          toast(`If an account exists for ${email.value.trim()}, a reset link is on its way.`);
        }, 'Sending a reset link…');
      } }, 'Forgot password?')),
    status);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!email.value.trim() || !password.value) { say('Enter your email and password.', false); return; }
    password.autocomplete = 'current-password';
    attempt(() => account.signInEmail(email.value.trim(), password.value), 'Signing in…');
  });

  const google = button('Continue with Google', { onClick: () => {
    // No await before this call: the browser only allows the sign-in window
    // as a direct result of the click.
    account.signInGoogle().catch((err) => say(err.message, false));
  } });

  return [
    st.linkedEmail ? h('div', { class: 'notice' }, h('p', null, `Signed out. The words here were last synced with ${st.linkedEmail}. Sign in again to resume.`)) : null,
    h('div', null, google),
    h('div', { class: 'or-rule small muted' }, h('span', null, 'or use email')),
    form,
    h('p', { class: 'small muted' }, SYNCED)
  ];
}

/** The section element. Returns [element, cleanup]. */
export function accountSection() {
  const body = h('div', { class: 'body' });
  const draw = (st) => {
    if (st.phase === 'in') mount(body, signedIn(st));
    else if (st.phase === 'loading' || st.phase === 'off') mount(body, h('div', { class: 'cluster small muted' }, h('span', { class: 'spinner' }), 'Loading sign-in…'));
    else if (st.phase === 'unavailable') mount(body, h('p', { class: 'small muted' }, st.error), h('div', null, button('Try again', { icon: 'refresh', onClick: () => account.load().catch(() => {}) })));
    else mount(body, signedOut(st));
  };
  const el = h('section', { id: 'settings-account' },
    h('header', null, h('h2', null, 'Account'),
      h('p', null, 'Optional. Sign in to keep your words and progress in sync on all your devices. Without an account, everything stays in this browser.')),
    body);

  let last = '';
  const off = account.subscribe((st) => {
    // Redraw only when something visible changed, so typing is not interrupted.
    const key = `${st.phase}|${st.email}|${st.linkedEmail}|${st.phase === 'in' ? `${st.syncing}|${st.error}|${st.lastSync}` : ''}`;
    if (key !== last) { last = key; draw(st); }
  });
  const st = account.status();
  last = `${st.phase}|${st.email}|${st.linkedEmail}|${st.phase === 'in' ? `${st.syncing}|${st.error}|${st.lastSync}` : ''}`;
  draw(st);
  // Load the SDK now so the Google button can open its window at once.
  account.load().catch(() => {});
  return [el, off];
}
