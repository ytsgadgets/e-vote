const app = document.querySelector('#app');
const state = {
  page: location.pathname.startsWith('/admin') ? 'admin' : 'public',
  election: null,
  voter: null,
  admin: null,
  adminSetup: null,
  adminAuthMode: 'login',
  dashboard: null,
  credentials: [],
  selected: {},
  authMode: 'register',
  legacyLogin: false,
  registrationCredentials: null,
  scheduleDraft: null,
  error: '',
  notice: '',
  busy: false,
};

function node(tag, className = '', text = '') {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== '') item.textContent = text;
  return item;
}

function add(parent, ...children) {
  for (const child of children) {
    if (child == null) continue;
    parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return parent;
}

function button(label, className, onClick, disabled = false) {
  const item = node('button', className, label);
  item.type = 'button';
  item.disabled = disabled;
  item.addEventListener('click', onClick);
  return item;
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the election server. Check your connection and try again.');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  return payload;
}

function showError(message) {
  state.error = message || '';
}

function notice(message) {
  state.notice = message || '';
}

function statusPill(status) {
  const labels = { draft: 'Voting not started', open: 'Voting open', closed: 'Election closed' };
  return node(`span`, `status-pill status-${status}`, labels[status] || status);
}

function formatDateTime(value) {
  if (!value) return 'Not set';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not set';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function localDateTimeValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function scheduleTimeValue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function renderFrame(content) {
  const frame = node('div', 'site-frame');
  const header = node('header', 'topbar');
  const brand = node('a', 'brand-lockup');
  brand.href = '/';
  const brandMark = node('span', 'brand-mark', 'IV');
  const brandText = node('span', 'brand-name', 'IVSSU');
  add(brand, brandMark, brandText);
  const nav = node('nav', 'top-nav');
  const portal = node('a', 'nav-link', 'Member portal');
  portal.href = '/';
  const admin = node('a', 'nav-link nav-admin', state.admin ? 'Committee dashboard' : 'Committee');
  admin.href = '/admin';
  add(nav, portal, admin);
  add(header, brand, nav);
  const main = node('main', 'main-content');
  main.append(content);
  const footer = node('footer', 'site-footer');
  const identity = node('div');
  add(
    identity,
    node('strong', '', "Ife Varsity Saki Students' Union"),
    node('span', '', 'Obafemi Awolowo University · Ile-Ife, Osun State, Nigeria'),
  );
  const mail = node('a', '', 'ifevarsitysakistudentsunion@gmail.com');
  mail.href = 'mailto:ifevarsitysakistudentsunion@gmail.com';
  add(footer, identity, mail);
  add(frame, header, main, footer);
  return frame;
}

function errorBanner() {
  if (!state.error) return null;
  const banner = node('div', 'alert alert-error');
  banner.setAttribute('role', 'alert');
  return add(banner, node('span', 'alert-icon', '!'), node('p', '', state.error));
}

function noticeBanner() {
  if (!state.notice) return null;
  const banner = node('div', 'alert alert-success');
  return add(banner, node('span', 'alert-icon', '✓'), node('p', '', state.notice));
}

function grouped(candidates = []) {
  const offices = new Map();
  for (const candidate of candidates) {
    if (!offices.has(candidate.office)) offices.set(candidate.office, []);
    offices.get(candidate.office).push(candidate);
  }
  return [...offices].map(([office, members]) => ({ office, candidates: members }));
}

function renderPublic() {
  const page = node('div');
  const election = state.election;
  const hero = node('section', 'hero');
  const heroCopy = node('div', 'hero-copy');
  const eyebrow = node('p', 'eyebrow');
  add(eyebrow, node('span', 'eyebrow-dot'), 'Official election portal');
  const title = node('h1');
  title.append('Your voice. ', node('span', 'text-green', 'Your union.'));
  const intro = node(
    'p',
    'hero-intro',
    "Cast your ballot for the IVSSU Central Executives Council. One verified member, one credential, one ballot.",
  );
  const location = node('p', 'hero-location', 'Obafemi Awolowo University · Ile-Ife, Osun State');
  const heroActions = node('div', 'hero-actions');
  const scrollLink = node('a', 'button button-dark', 'Go to voter sign in');
  scrollLink.href = '#member-access';
  const countdown = node('span', 'hero-note', 'Secure member access');
  add(heroActions, scrollLink, countdown);
  add(heroCopy, eyebrow, title, intro, location, heroActions);

  const noticeCard = node('aside', 'notice-card');
  const noticeIcon = node('span', 'notice-icon', '◷');
  const noticeContent = node('div');
  add(
    noticeContent,
    node('p', 'notice-label', 'Screening & election day'),
    node('h2', '', 'Tuesday, 29 December 2026'),
    node('p', 'notice-time', 'Screening begins at 7:00 PM WAT'),
  );
  const meet = node('a', 'meet-link');
  meet.href = election?.screening_url || 'https://meet.google.com/ywu-opgk-pnd';
  meet.target = '_blank';
  meet.rel = 'noreferrer';
  add(meet, 'Join Google Meet ', node('span', '', '↗'));
  const scheduleSummary = node('div', 'notice-schedule');
  add(
    scheduleSummary,
    node('span', '', `Voting starts · ${formatDateTime(election?.voting_starts_at)}`),
    node('span', '', `Voting closes · ${formatDateTime(election?.voting_closes_at)}`),
    node('span', '', `Registration closes · ${formatDateTime(election?.registration_closes_at)}`),
  );
  add(
    noticeCard,
    noticeIcon,
    noticeContent,
    meet,
    node('p', 'notice-footnote', 'Voting opens after screening and the scheduled start time.'),
    scheduleSummary,
  );
  add(hero, heroCopy, noticeCard);

  const statusRow = node('div', 'election-status-row');
  add(
    statusRow,
    statusPill(election?.status || 'draft'),
    node(
      'span',
      'status-detail',
      election?.status === 'open'
        ? `Voting closes ${formatDateTime(election.voting_closes_at)}.`
        : election?.status === 'closed'
          ? 'Voting has ended. Results are available below.'
          : election?.voting_starts_at
            ? `Voting is scheduled to open ${formatDateTime(election.voting_starts_at)}.`
            : 'The committee will open the ballot after screening is complete.',
    ),
  );

  const body = node('section', 'portal-grid');
  const candidateCard = node('section', 'panel candidate-panel');
  const candidateHeader = node('div', 'panel-heading');
  const headingCopy = node('div');
  add(headingCopy, node('p', 'eyebrow', 'The ballot'), node('h2', '', 'Aspirants by position'));
  add(
    candidateHeader,
    headingCopy,
    node('span', 'panel-count', election ? `${election.candidates.length} candidates` : 'Loading'),
  );
  candidateCard.append(candidateHeader);
  const note = node(
    'p',
    'candidate-note',
    election?.status === 'draft'
      ? 'Candidates are subject to electoral committee screening. Only cleared aspirants appear once voting opens.'
      : election?.status === 'open'
        ? 'These cleared candidates are on the active ballot.'
        : 'These were the cleared candidates on the final ballot.',
  );
  candidateCard.append(note);
  const list = node('div', 'office-list');
  for (const { office, candidates } of grouped(election?.candidates || [])) {
    const officeCard = node('article', 'office-card');
    const officeTitle = node('h3', '', office);
    const names = node('ul', 'candidate-list');
    for (const candidate of candidates) {
      const line = node('li', 'candidate-line');
      const name = node('span', 'candidate-name', candidate.name);
      const screeningText = {
        pending: 'Pending screening',
        cleared: 'Cleared',
        disqualified: 'Not cleared',
      }[candidate.screening_status];
      add(line, name, node('span', `candidate-state ${candidate.screening_status}`, screeningText || 'Candidate'));
      names.append(line);
    }
    add(officeCard, officeTitle, names);
    list.append(officeCard);
  }
  if (election && !election.candidates.length) {
    list.append(node('p', 'empty-state', 'The committee has not published any candidates yet.'));
  }
  candidateCard.append(list);

  const accessCard = node('section', 'panel access-panel');
  accessCard.id = 'member-access';
  accessCard.append(
    node('span', 'access-icon', '↗'),
    node('p', 'eyebrow', 'Eligible members'),
    node('h2', '', state.voter ? 'Your voting space' : 'Member access'),
  );
  add(accessCard, errorBanner(), noticeBanner());
  if (!state.voter) {
    accessCard.append(renderAuthSwitch(election));
    if (state.registrationCredentials) accessCard.append(renderRegistrationCredentials());
    accessCard.append(state.authMode === 'register' ? renderVoterRegistrationForm(election) : renderVoterLoginForm());
  } else {
    renderVoterSpace(accessCard);
  }
  const securityNote = node('div', 'security-note');
  add(securityNote, node('span', 'security-check', '✓'), node('p', '', 'Your ballot is recorded separately from the voter participation register. Never share your voter password.'));
  accessCard.append(securityNote);
  add(body, candidateCard, accessCard);

  const pageFooter = node('div', 'page-note');
  add(pageFooter, node('span', 'page-note-icon', 'i'), node('p', '', 'Need help with eligibility or access? Contact the Electoral Committee using the official union channels.'));

  add(page, hero, statusRow, body);
  if (election?.status === 'closed' && election.results) page.append(renderResults(election.results));
  page.append(pageFooter);
  return page;
}

function field(labelText, type, options = {}) {
  const wrapper = node('label', 'field');
  const label = node('span', 'field-label', labelText);
  const input = node('input', 'text-input');
  input.type = type;
  input.name = options.name || '';
  input.placeholder = options.placeholder || '';
  input.autocomplete = options.autocomplete || 'off';
  input.required = Boolean(options.required);
  if (options.inputmode) input.inputMode = options.inputmode;
  if (options.maxlength) input.maxLength = Number(options.maxlength);
  if (options.minlength) input.minLength = Number(options.minlength);
  if (options.pattern) input.pattern = options.pattern;
  add(wrapper, label, input);
  return wrapper;
}

function renderAuthSwitch(election) {
  const tabs = node('div', 'auth-tabs');
  const register = button(
    'Create voter account',
    `auth-tab ${state.authMode === 'register' ? 'active' : ''}`,
    () => {
      state.authMode = 'register';
      showError('');
      render();
    },
    !election?.registration_open,
  );
  const signIn = button('Already registered? Sign in', `auth-tab ${state.authMode === 'login' ? 'active' : ''}`, () => {
    state.authMode = 'login';
    showError('');
    render();
  });
  add(tabs, register, signIn);
  if (!election?.registration_open) {
    tabs.append(node('p', 'form-help', 'New voter registration is closed. Existing approved voters can still sign in.'));
  }
  return tabs;
}

function renderVoterRegistrationForm(election) {
  if (!election?.registration_open) {
    const closed = node('div', 'locked-card');
    add(
      closed,
      node('span', 'locked-icon', '◷'),
      node('h3', '', 'Voter registration is closed'),
      node(
        'p',
        '',
        election?.registration_closes_at
          ? `Registration closed ${formatDateTime(election.registration_closes_at)}. Contact the electoral committee if you need help.`
          : 'The electoral committee has closed new registrations.',
      ),
    );
    return closed;
  }

  const form = node('form', 'stack-form');
  form.autocomplete = 'on';
  const intro = node(
    'p',
    'form-intro',
    'Register with your student number. The committee checks each registration against the eligible union-member list before voting access is approved.',
  );
  const name = field('Full name', 'text', {
    name: 'name',
    autocomplete: 'name',
    placeholder: 'Enter your name as registered with the university',
    required: true,
  });
  const email = field('Email address', 'email', {
    name: 'email',
    autocomplete: 'email',
    placeholder: 'you@example.com',
    required: true,
  });
  const matric = field('Student / matric number', 'text', {
    name: 'matric_number',
    autocomplete: 'off',
    placeholder: 'Enter your official student number',
    required: true,
  });
  const verify = node('label', 'verify-check');
  const checkbox = node('input');
  checkbox.type = 'checkbox';
  checkbox.name = 'confirm_eligible';
  checkbox.required = true;
  add(verify, checkbox, node('span', '', 'I am an IVSSU member and the information above is correct.'));
  const submit = node('button', 'button button-green button-wide', state.busy ? 'Submitting registration…' : 'Register as a voter');
  submit.type = 'submit';
  submit.disabled = state.busy;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    if (values.get('confirm_eligible') !== 'on') {
      showError('Confirm your IVSSU membership before registering.');
      render();
      return;
    }
    showError('');
    notice('');
    state.busy = true;
    render();
    try {
      const result = await request('/api/voter/register', {
        method: 'POST',
        body: {
          name: values.get('name'),
          email: values.get('email'),
          matric_number: values.get('matric_number'),
        },
      });
      state.registrationCredentials = result.credentials;
      state.authMode = 'login';
      notice(result.message);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  add(form, intro, name, email, matric, verify, submit);
  return form;
}

function renderRegistrationCredentials() {
  const panel = node('div', 'credential-area voter-credential-area');
  add(
    panel,
    node('h3', '', 'Save your voter credentials'),
    node(
      'p',
      'credential-warning',
      'Your 45-digit password is shown only once. Keep it private. You can sign in after your registration is approved.',
    ),
  );
  const codes = node('div', 'credential-codes');
  add(
    codes,
    node('span', '', `Email: ${state.registrationCredentials.email}`),
    node('span', '', `45-digit password: ${state.registrationCredentials.password}`),
  );
  const copy = button('Copy credentials', 'button button-quiet button-small', async () => {
    try {
      await navigator.clipboard.writeText(
        `${state.registrationCredentials.email}\t${state.registrationCredentials.password}`,
      );
      notice('Credentials copied. Store them securely.');
    } catch {
      showError('Clipboard access is unavailable. Copy the credentials from this card.');
    }
    render();
  });
  add(panel, codes, copy);
  return panel;
}

function renderVoterLoginForm() {
  const form = node('form', 'stack-form');
  form.autocomplete = 'off';
  const intro = node(
    'p',
    'form-intro',
    state.legacyLogin
      ? 'For voter credentials issued before the email and 45-digit password update, enter your existing voter ID and access code.'
      : 'Sign in with the email address you registered and your private 45-digit voter password. Pending registrations must be approved before sign-in.',
  );
  const fields = state.legacyLogin
    ? [
        field('Existing voter ID', 'text', {
          name: 'voter_id',
          autocomplete: 'username',
          placeholder: 'IVSSU-XXXX-XXXX-XXXX',
          required: true,
        }),
        field('Existing access code', 'password', {
          name: 'access_code',
          autocomplete: 'one-time-code',
          placeholder: 'Enter your access code',
          required: true,
        }),
      ]
    : [
        field('Email address', 'email', {
          name: 'email',
          autocomplete: 'username',
          placeholder: 'you@example.com',
          required: true,
        }),
        field('45-digit voter password', 'password', {
          name: 'password',
          autocomplete: 'one-time-code',
          inputmode: 'numeric',
          maxlength: '45',
          minlength: '45',
          pattern: '[0-9]{45}',
          placeholder: 'Enter your 45-digit password',
          required: true,
        }),
      ];
  const legacyToggle = button(
    state.legacyLogin ? 'Use email and 45-digit password instead' : 'Use previously issued voter credentials',
    'button button-quiet button-small',
    () => {
      state.legacyLogin = !state.legacyLogin;
      showError('');
      render();
    },
  );
  const submit = node('button', 'button button-green button-wide', state.busy ? 'Checking credentials…' : 'Continue securely');
  submit.type = 'submit';
  submit.disabled = state.busy;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    showError('');
    notice('');
    state.busy = true;
    render();
    try {
      await request('/api/voter/login', {
        method: 'POST',
        body: state.legacyLogin
          ? { voter_id: values.get('voter_id'), access_code: values.get('access_code') }
          : { email: values.get('email'), password: values.get('password') },
      });
      const session = await request('/api/voter/session');
      if (!session.voter) throw new Error('The voter session could not be established. Sign in again.');
      state.voter = session;
      state.selected = {};
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  add(form, intro, legacyToggle, ...fields, submit);
  return form;
}

function renderVoterSpace(container) {
  const session = state.voter;
  const voter = session.voter;
  const welcome = node('div', 'signed-in-card');
  const identity = node('div');
  add(identity, node('span', 'small-label', 'Signed in as'), node('strong', '', voter.name));
  const signOut = button('Sign out', 'button button-quiet button-small', async () => {
    state.busy = true;
    try {
      await request('/api/voter/logout', { method: 'POST', body: {} });
      state.voter = null;
      state.selected = {};
      showError('');
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  }, state.busy);
  add(welcome, identity, signOut);
  container.append(welcome);

  if (voter.has_voted) {
    const done = node('div', 'done-card');
    add(done, node('span', 'done-icon', '✓'), node('h3', '', 'Your ballot has been recorded'), node('p', '', 'This voter credential cannot submit another ballot. Thank you for taking part.'));
    container.append(done);
    return;
  }

  if (session.election.status !== 'open') {
    const locked = node('div', 'locked-card');
    add(
      locked,
      node('span', 'locked-icon', '◷'),
      node('h3', '', session.election.status === 'closed' ? 'Voting has ended' : 'The ballot is not open yet'),
      node('p', '', session.election.status === 'draft'
        ? 'The electoral committee will open voting after screening is complete.'
        : 'The election has been closed by the committee.'),
    );
    container.append(locked);
    return;
  }

  const form = node('form', 'ballot-form');
  form.append(
    node('p', 'form-intro', 'Choose one aspirant or abstain for every position. You cannot change a submitted ballot.'),
  );
  const officeGroups = grouped(session.election.candidates);
  for (const { office, candidates } of officeGroups) {
    const fieldset = node('fieldset', 'ballot-office');
    fieldset.append(node('legend', '', office));
    for (const candidate of candidates) {
      fieldset.append(radioOption(office, String(candidate.id), candidate.name));
    }
    fieldset.append(radioOption(office, 'abstain', 'Abstain from this position'));
    form.append(fieldset);
  }
  const submit = node('button', 'button button-green button-wide', state.busy ? 'Submitting ballot…' : 'Submit my ballot');
  submit.type = 'submit';
  submit.disabled = state.busy;
  form.append(submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (officeGroups.some(({ office }) => state.selected[office] === undefined)) {
      showError('Choose a candidate or abstain for every position.');
      render();
      return;
    }
    if (!window.confirm('Submit your ballot now? This cannot be undone and this credential can only vote once.')) return;
    state.busy = true;
    showError('');
    render();
    try {
      const choices = officeGroups.map(({ office }) => ({
        office,
        candidate_id: state.selected[office] === 'abstain' ? null : Number(state.selected[office]),
      }));
      await request('/api/voter/ballot', { method: 'POST', body: { choices } });
      state.voter.voter.has_voted = true;
      state.selected = {};
    } catch (error) {
      showError(error.message);
      if (error.status === 409) {
        try {
          state.voter = await request('/api/voter/session');
        } catch (sessionError) {
          showError(sessionError.message);
        }
      }
    } finally {
      state.busy = false;
      render();
    }
  });
  container.append(form);
}

function radioOption(office, value, labelText) {
  const label = node('label', 'radio-option');
  const input = node('input');
  input.type = 'radio';
  input.name = `office-${office}`;
  input.value = value;
  input.checked = state.selected[office] === value;
  input.addEventListener('change', () => {
    state.selected[office] = value;
  });
  add(label, input, node('span', '', labelText));
  return label;
}

function renderResults(results) {
  const section = node('section', 'panel results-panel');
  const header = node('div', 'panel-heading');
  add(header, node('div', '', 'Published election results'), node('span', 'panel-count', `${results.ballots} ballots`));
  section.append(header);
  const grid = node('div', 'results-grid');
  for (const office of results.offices) {
    const card = node('article', 'result-card');
    card.append(node('h3', '', office.office));
    for (const candidate of office.candidates) {
      const row = node('div', 'result-row');
      add(row, node('span', '', candidate.name), node('strong', '', String(candidate.votes)));
      card.append(row);
    }
    card.append(node('p', 'result-abstain', `Abstentions · ${office.abstentions}`));
    grid.append(card);
  }
  section.append(grid);
  return section;
}

function renderAdmin() {
  if (!state.dashboard) {
    if (state.adminSetup?.setup_required) return renderAdminCredentialForm(false);
    if (state.adminAuthMode === 'recovery') return renderAdminCredentialForm(true);
    return renderAdminLogin();
  }
  const data = state.dashboard;
  const page = node('div', 'admin-layout');
  const heading = node('section', 'admin-heading');
  const title = node('div');
  add(title, node('p', 'eyebrow', 'IVSSU · Electoral Committee'), node('h1', '', 'Election control room'), node('p', 'hero-location', data.election.title));
  const actions = node('div', 'admin-actions');
  const publicLink = node('a', 'button button-quiet', 'View voter portal');
  publicLink.href = '/';
  const signOut = button('Sign out', 'button button-quiet', async () => {
    try {
      await request('/api/admin/logout', { method: 'POST', body: {} });
      state.dashboard = null;
      state.admin = null;
      showError('');
    } catch (error) {
      showError(error.message);
    } finally {
      render();
    }
  });
  add(actions, publicLink, signOut);
  add(heading, title, actions);

  const warning = node('div', 'admin-security-note');
  add(warning, node('span', 'security-check', '✓'), node('p', '', 'Ballots are stored apart from participation records. The committee dashboard shows aggregate turnout only, not a list of who voted.'));

  const controls = node('section', 'panel election-control');
  const statusTitle = node('div');
  add(statusTitle, node('p', 'eyebrow', 'Election status'), node('h2', '', data.election.title));
  const statusControls = node('div', 'status-controls');
  statusControls.append(statusPill(data.election.status));
  if (data.election.status === 'draft') {
    const pending = data.candidates.filter((candidate) => candidate.screening_status === 'pending').length;
    const offices = [...new Set(data.candidates.map((candidate) => candidate.office))];
    const hasUnclearedOffice = offices.some((office) => !data.candidates.some((candidate) => candidate.office === office && candidate.screening_status === 'cleared'));
    const canOpen = pending === 0 && !hasUnclearedOffice && data.stats.eligible > 0;
    statusControls.append(button('Open voting', 'button button-green', () => changeElectionStatus('open'), state.busy || !canOpen));
  } else if (data.election.status === 'open') {
    statusControls.append(button('Close voting', 'button button-danger', () => changeElectionStatus('closed'), state.busy));
  } else {
    statusControls.append(node('span', 'closed-label', 'Results published'));
  }
  add(controls, statusTitle, statusControls);

  const summary = node('div', 'stats-grid');
  summary.append(
    statCard('Approved voters', data.stats.eligible, `${data.stats.pending} registration(s) pending review`, '♙'),
    statCard('Ballots recorded', data.stats.voted, 'One per member credential', '✓'),
    statCard('Turnout', `${data.stats.turnout}%`, 'Of active credentials', '%'),
    statCard('Screening decisions', `${data.candidates.filter((candidate) => candidate.screening_status !== 'pending').length}/${data.candidates.length}`, 'Completed by committee', '◷'),
  );

  const candidatesPanel = node('section', 'panel');
  add(candidatesPanel, node('p', 'eyebrow', 'Committee review'), node('h2', 'panel-title', 'Candidates & screening'));
  candidatesPanel.append(node('p', 'candidate-note', 'Add or update candidates and positions before voting starts. Only cleared aspirants appear on the ballot.'));
  candidatesPanel.append(renderAddCandidateForm(data.election.status, data.offices));
  const candidateList = node('div', 'admin-candidate-list');
  for (const candidate of data.candidates) {
    const row = node('div', 'admin-candidate-row');
    const details = node('div');
    details.className = 'admin-candidate-fields';
    const nameInput = node('input', 'text-input');
    nameInput.value = candidate.name;
    nameInput.setAttribute('aria-label', `Candidate name: ${candidate.name}`);
    const officeInput = createOfficeSelect(data.offices, candidate.office);
    officeInput.setAttribute('aria-label', `Position for ${candidate.name}`);
    officeInput.disabled = state.busy || data.election.status !== 'draft';
    add(details, nameInput, officeInput);
    const select = node('select', 'select-input');
    select.setAttribute('aria-label', `Screening for ${candidate.name}`);
    for (const [value, label] of [['pending', 'Pending'], ['cleared', 'Cleared'], ['disqualified', 'Disqualified']]) {
      const option = node('option', '', label);
      option.value = value;
      option.selected = candidate.screening_status === value;
      select.append(option);
    }
    select.disabled = state.busy || data.election.status !== 'draft';
    select.addEventListener('change', () => updateScreening(candidate.id, select.value));
    const actions = node('div', 'candidate-actions');
    const save = button('Save', 'button button-quiet button-small', () =>
      updateCandidate(candidate.id, nameInput.value, officeInput.value),
      state.busy || data.election.status !== 'draft',
    );
    const remove = button('Remove', 'button button-danger button-small', () => removeCandidate(candidate), state.busy || data.election.status !== 'draft');
    add(actions, select, save, remove);
    add(row, details, actions);
    candidateList.append(row);
  }
  candidatesPanel.append(candidateList);

  const schedulePanel = renderSchedulePanel(data);
  const resetPanel = renderElectionResetPanel(data.election.status);
  const memberGrid = node('div', 'admin-member-grid');
  if (data.election.status === 'draft') {
    memberGrid.append(renderIssueForm());
    memberGrid.append(renderVoterRoster(data.voters));
  }

  add(
    page,
    errorBanner(),
    noticeBanner(),
    heading,
    warning,
    controls,
    summary,
    schedulePanel,
    candidatesPanel,
    memberGrid,
    resetPanel,
  );
  if (data.election.status === 'closed' && data.results) page.append(renderResults(data.results));
  return page;
}

function renderElectionResetPanel(status) {
  const panel = node('section', 'panel reset-panel');
  add(
    panel,
    node('p', 'eyebrow', 'Danger zone'),
    node('h2', 'panel-title', 'Clear test election data'),
    node(
      'p',
      'candidate-note',
      'This permanently deletes voters, registrations, credentials, ballots, results, schedules, screening decisions, and candidate edits. It restores the original seven candidates. The admin account and current admin session are kept.',
    ),
  );
  if (status === 'open') {
    panel.append(node('p', 'form-help', 'Reset is disabled while voting is open.'));
  }
  const form = node('form', 'stack-form reset-form');
  const password = field('Confirm committee password', 'password', {
    name: 'password',
    autocomplete: 'current-password',
    required: true,
  });
  const confirmation = field('Type RESET ELECTION to confirm', 'text', {
    name: 'confirmation',
    autocomplete: 'off',
    placeholder: 'RESET ELECTION',
    required: true,
  });
  const submit = node('button', 'button button-danger', state.busy ? 'Clearing election data…' : 'Clear election data');
  submit.type = 'submit';
  submit.disabled = state.busy || status === 'open';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    if (values.get('confirmation') !== 'RESET ELECTION') {
      showError('Type RESET ELECTION exactly to confirm the reset.');
      render();
      return;
    }
    state.busy = true;
    showError('');
    render();
    try {
      await request('/api/admin/election/reset', {
        method: 'POST',
        body: {
          password: values.get('password'),
          confirmation: values.get('confirmation'),
        },
      });
      state.credentials = [];
      state.memberDraft = '';
      state.selected = {};
      notice('Test election data cleared. Admin account and session kept; original candidates restored.');
      await loadAdminDashboard(false);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  for (const input of form.querySelectorAll('input')) input.disabled = state.busy || status === 'open';
  add(form, password, confirmation, submit);
  panel.append(form);
  return panel;
}

function statCard(label, value, detail, icon) {
  const card = node('article', 'stat-card');
  add(card, node('span', 'stat-icon', icon), node('p', 'stat-label', label), node('strong', 'stat-value', String(value)), node('span', 'stat-detail', detail));
  return card;
}

function renderSchedulePanel(data) {
  const panel = node('section', 'panel schedule-panel');
  add(
    panel,
    node('p', 'eyebrow', 'Registration & voting schedule'),
    node('h2', 'panel-title', 'Control the election timeline'),
    node(
      'p',
      'candidate-note',
      'Times use your device’s local timezone. Registration and ballot deadlines are enforced by the server, even if the dashboard is closed.',
    ),
  );
  const form = node('form', 'schedule-form');
  const registrationToggle = node('label', 'verify-check schedule-toggle');
  const registrationOpen = node('input');
  registrationOpen.type = 'checkbox';
  registrationOpen.name = 'registration_open';
  registrationOpen.checked = Boolean(data.election.registration_open);
  add(
    registrationToggle,
    registrationOpen,
    node('span', '', 'Accept new self-registrations'),
  );
  const registrationClose = field('Registration closes at', 'datetime-local', {
    name: 'registration_closes_at',
  });
  registrationClose.querySelector('input').value = localDateTimeValue(data.election.registration_closes_at);
  const votingStart = field('Voting starts at', 'datetime-local', { name: 'voting_starts_at' });
  votingStart.querySelector('input').value = localDateTimeValue(data.election.voting_starts_at);
  const votingClose = field('Voting closes at', 'datetime-local', { name: 'voting_closes_at' });
  votingClose.querySelector('input').value = localDateTimeValue(data.election.voting_closes_at);
  const submit = node('button', 'button button-green', state.busy ? 'Saving schedule…' : 'Save schedule');
  submit.type = 'submit';
  submit.disabled = state.busy || data.election.status !== 'draft';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    state.busy = true;
    showError('');
    try {
      await request('/api/admin/election/schedule', {
        method: 'PATCH',
        body: {
          registration_open: values.get('registration_open') === 'on',
          registration_closes_at: scheduleTimeValue(values.get('registration_closes_at')),
          voting_starts_at: scheduleTimeValue(values.get('voting_starts_at')),
          voting_closes_at: scheduleTimeValue(values.get('voting_closes_at')),
        },
      });
      notice('Registration and voting schedule saved.');
      await loadAdminDashboard(false);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  add(form, registrationToggle, registrationClose, votingStart, votingClose, submit);
  if (data.election.status !== 'draft') {
    const locked = node('p', 'form-help', 'The schedule is locked because voting has started or ended.');
    panel.append(locked);
    for (const input of form.querySelectorAll('input')) input.disabled = true;
  }
  panel.append(form);
  return panel;
}

function createOfficeSelect(offices, selectedOffice = '') {
  const select = node('select', 'select-input');
  if (!selectedOffice) {
    const placeholder = node('option', '', 'Select a post');
    placeholder.value = '';
    placeholder.disabled = true;
    placeholder.selected = true;
    select.append(placeholder);
  }
  for (const office of offices) {
    const option = node('option', '', office);
    option.value = office;
    option.selected = office === selectedOffice;
    select.append(option);
  }
  return select;
}

function renderAddCandidateForm(status, offices) {
  const form = node('form', 'candidate-add-form');
  const officeField = node('label', 'field');
  const office = createOfficeSelect(offices);
  office.name = 'office';
  office.required = true;
  add(officeField, node('span', 'field-label', 'Position'), office);
  const name = field('Candidate name', 'text', {
    name: 'name',
    placeholder: 'Full name',
    required: true,
  });
  const submit = node('button', 'button button-green', state.busy ? 'Adding…' : 'Add candidate');
  submit.type = 'submit';
  submit.disabled = state.busy || status !== 'draft';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    state.busy = true;
    showError('');
    try {
      await request('/api/admin/candidates', {
        method: 'POST',
        body: { office: values.get('office'), name: values.get('name') },
      });
      notice('Candidate added. Set their screening status before opening voting.');
      await loadAdminDashboard(false);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  add(form, officeField, name, submit);
  return form;
}

async function updateCandidate(id, name, office) {
  state.busy = true;
  showError('');
  try {
    await request(`/api/admin/candidates/${id}`, {
      method: 'PATCH',
      body: { name, office },
    });
    notice('Candidate details updated.');
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

async function removeCandidate(candidate) {
  if (!window.confirm(`Remove ${candidate.name} from ${candidate.office}?`)) return;
  state.busy = true;
  showError('');
  try {
    await request(`/api/admin/candidates/${candidate.id}`, { method: 'DELETE' });
    notice('Candidate removed.');
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

function renderIssueForm() {
  const panel = node('section', 'panel');
  add(panel, node('p', 'eyebrow', 'Eligible voter roster'), node('h2', 'panel-title', 'Issue voting credentials'));
  panel.append(node('p', 'candidate-note', 'Enter one member per line as: Full name | student/matric number | email. Student numbers are encrypted in storage and visible only in the committee roster.'));
  const form = node('form', 'stack-form');
  const label = node('label', 'field');
  add(label, node('span', 'field-label', 'Member names, student numbers, and email addresses'));
  const textarea = node('textarea', 'text-input textarea');
  textarea.name = 'members';
  textarea.required = true;
  textarea.placeholder = 'Ada Member | SSU/2024/001 | ada@example.com\nBola Member | SSU/2024/002 | bola@example.com';
  textarea.value = state.memberDraft || '';
  textarea.addEventListener('input', () => {
    state.memberDraft = textarea.value;
  });
  label.append(textarea);
  const submit = node('button', 'button button-green button-wide', state.busy ? 'Generating…' : 'Generate one-time credentials');
  submit.type = 'submit';
  submit.disabled = state.busy;
  add(form, label, node('p', 'form-help', 'Each email and student number can be used once. Save and distribute the generated email and 45-digit password privately.'), submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const members = String(new FormData(form).get('members') || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [name = '', matric_number = '', email = ''] = line.split('|').map((part) => part.trim());
        return { name, matric_number, email };
      });
    state.busy = true;
    showError('');
    state.credentials = [];
    try {
      const result = await request('/api/admin/voters', { method: 'POST', body: { members } });
      state.credentials = result.credentials;
      state.memberDraft = '';
      notice(`${result.credentials.length} voter credential packet(s) created. Save them before leaving this page.`);
      await loadAdminDashboard(false);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  panel.append(form);
  if (state.credentials.length) panel.append(renderCredentials(state.credentials));
  return panel;
}

function renderCredentials(credentials) {
  const area = node('section', 'credential-area');
  const head = node('div', 'credential-header');
  const copy = button('Copy all', 'button button-quiet button-small', async () => {
    const text = credentials.map((item) => `${item.name}\t${item.email}\t${item.password}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      notice('Credentials copied. Store and distribute them securely.');
    } catch {
      showError('Clipboard access is unavailable. Copy each credential from the list.');
    }
    render();
  });
  add(head, node('strong', '', 'Save these credentials now'), copy);
  area.append(head);
  area.append(node('p', 'credential-warning', 'Passwords are displayed only once. Refreshing or leaving this page will clear them.'));
  for (const credential of credentials) {
    const line = node('div', 'credential-row');
    const codes = node('div', 'credential-codes');
    add(codes, node('span', '', credential.email), node('span', '', credential.password));
    add(line, node('strong', '', credential.name), codes);
    area.append(line);
  }
  return area;
}

function renderVoterRoster(voters) {
  const panel = node('section', 'panel');
  add(panel, node('p', 'eyebrow', 'Member access'), node('h2', 'panel-title', 'Voter registrations'));
  panel.append(node('p', 'candidate-note', 'Check registration details against the official union-member list before approving. Student numbers are decrypted for committee review only.'));
  if (!voters.length) {
    panel.append(node('p', 'empty-state', 'No members have registered yet.'));
    return panel;
  }
  const list = node('div', 'roster-list');
  for (const voter of voters) {
    const row = node('div', 'roster-row');
    const info = node('div');
    const status = voter.registration_status === 'pending'
      ? 'Awaiting committee approval'
      : voter.registration_status === 'rejected'
        ? 'Registration rejected'
        : voter.is_active
          ? 'Approved · active'
          : 'Approved · access revoked';
    add(
      info,
      node('strong', '', voter.name),
      node('span', 'roster-status', `${voter.email || 'Admin-issued account'} · ${voter.matric_number || 'Student number unavailable'}`),
      node('span', 'roster-status', status),
    );
    const actions = node('div', 'roster-actions');
    if (voter.registration_status === 'pending') {
      add(
        actions,
        button('Approve', 'button button-outline-green button-small', () => setVoterApproval(voter.id, 'approved'), state.busy),
        button('Reject', 'button button-danger button-small', () => setVoterApproval(voter.id, 'rejected'), state.busy),
      );
    } else if (voter.registration_status === 'approved') {
      actions.append(
        button(
          voter.is_active ? 'Revoke' : 'Re-enable',
          `button button-small ${voter.is_active ? 'button-quiet' : 'button-outline-green'}`,
          () => toggleVoter(voter),
          state.busy,
        ),
      );
    }
    add(row, info, actions);
    list.append(row);
  }
  panel.append(list);
  return panel;
}

async function setVoterApproval(id, status) {
  const message = status === 'approved'
    ? 'Approve this member after verifying their identity and student number against the official union roster?'
    : 'Reject this voter registration?';
  if (!window.confirm(message)) return;
  state.busy = true;
  showError('');
  try {
    await request(`/api/admin/voters/${id}/approval`, { method: 'PATCH', body: { status } });
    notice(status === 'approved' ? 'Member approved. Their voter credentials are now active.' : 'Registration rejected.');
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

function renderAdminLogin() {
  const page = node('section', 'admin-login-wrap');
  const card = node('div', 'panel admin-login-card');
  add(card, node('span', 'admin-login-mark', 'IV'), node('p', 'eyebrow', 'IVSSU · Electoral Committee'), node('h1', '', 'Committee sign in'));
  card.append(node('p', 'form-intro', 'Sign in with the committee account created for this election.'));
  const form = node('form', 'stack-form');
  const email = field('Committee email', 'email', {
    name: 'email',
    autocomplete: 'username',
    required: true,
    placeholder: 'committee@example.org',
  });
  const password = field('Password', 'password', {
    name: 'password',
    autocomplete: 'current-password',
    required: true,
    placeholder: 'Enter your password',
  });
  const submit = node('button', 'button button-green button-wide', state.busy ? 'Signing in…' : 'Sign in to dashboard');
  submit.type = 'submit';
  submit.disabled = state.busy;
  add(form, email, password, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError('');
    const values = new FormData(form);
    state.busy = true;
    render();
    try {
      await request('/api/admin/login', {
        method: 'POST',
        body: { email: values.get('email'), password: values.get('password') },
      });
      await loadAdminDashboard();
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  card.append(form);
  const recover = node('a', 'login-back', 'Forgot your committee password?');
  recover.href = '#admin-recovery';
  recover.addEventListener('click', (event) => {
    event.preventDefault();
    state.adminAuthMode = 'recovery';
    showError('');
    render();
  });
  const back = node('a', 'login-back', '← Return to voter portal');
  back.href = '/';
  add(card, recover, back);
  add(page, errorBanner(), card);
  return page;
}

function renderAdminCredentialForm(recovery) {
  const page = node('section', 'admin-login-wrap');
  const card = node('div', 'panel admin-login-card');
  const title = recovery ? 'Recover committee account' : 'Set up committee account';
  add(
    card,
    node('span', 'admin-login-mark', 'IV'),
    node('p', 'eyebrow', 'IVSSU · Electoral Committee'),
    node('h1', '', title),
    node(
      'p',
      'form-intro',
      recovery
        ? 'Use the one-time recovery code from the Render startup logs to set a new committee email and password.'
        : 'Create the first committee account. Enter the one-time setup code printed in the Render startup logs.',
    ),
  );
  const form = node('form', 'stack-form');
  const setupCode = field('One-time setup / recovery code', 'text', {
    name: 'setup_code',
    autocomplete: 'one-time-code',
    placeholder: 'Paste the code from Render logs',
    required: true,
  });
  const name = field('Administrator name', 'text', {
    name: 'name',
    autocomplete: 'name',
    placeholder: 'IVSSU Electoral Committee',
    required: true,
  });
  const email = field('Committee email', 'email', {
    name: 'email',
    autocomplete: 'email',
    placeholder: 'committee@example.org',
    required: true,
  });
  const password = field('New password', 'password', {
    name: 'password',
    autocomplete: 'new-password',
    placeholder: 'At least 12 characters, with upper/lowercase and a number',
    required: true,
  });
  const confirmation = field('Confirm new password', 'password', {
    name: 'confirm_password',
    autocomplete: 'new-password',
    placeholder: 'Enter the same password again',
    required: true,
  });
  const submit = node(
    'button',
    'button button-green button-wide',
    state.busy ? 'Saving account…' : recovery ? 'Reset committee account' : 'Create admin account',
  );
  submit.type = 'submit';
  submit.disabled = state.busy;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    showError('');
    state.busy = true;
    render();
    try {
      await request(recovery ? '/api/admin/recover' : '/api/admin/setup', {
        method: 'POST',
        body: {
          setup_code: values.get('setup_code'),
          name: values.get('name'),
          email: values.get('email'),
          password: values.get('password'),
          confirm_password: values.get('confirm_password'),
        },
      });
      state.adminAuthMode = 'login';
      notice(recovery ? 'Committee account recovered.' : 'Committee account created.');
      await loadAdminDashboard(false);
    } catch (error) {
      showError(error.message);
    } finally {
      state.busy = false;
      render();
    }
  });
  add(form, setupCode, name, email, password, confirmation, submit);
  card.append(form);
  card.append(
    node(
      'p',
      'form-help',
      state.adminSetup?.recovery_available
        ? 'The code is single-use and expires 30 minutes after the server starts. If it expires, restart/redeploy the service and use the new code in its startup logs.'
        : 'The setup/recovery code has expired or has already been used. Restart/redeploy the service, then use the new code in its startup logs.',
    ),
  );
  if (recovery) {
    const back = node('a', 'login-back', '← Return to committee sign in');
    back.href = '#admin-login';
    back.addEventListener('click', (event) => {
      event.preventDefault();
      state.adminAuthMode = 'login';
      showError('');
      render();
    });
    card.append(back);
  }
  add(page, errorBanner(), card);
  return page;
}

async function changeElectionStatus(status) {
  const promptText = status === 'open'
    ? 'Open voting now? This locks the candidate screening and voter roster.'
    : 'Close voting now? Results will become public and this cannot be undone.';
  if (!window.confirm(promptText)) return;
  state.busy = true;
  showError('');
  render();
  try {
    await request('/api/admin/election/status', { method: 'PATCH', body: { status } });
    notice(status === 'open' ? 'Voting is now open.' : 'Election closed. Results are now public.');
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

async function updateScreening(id, status) {
  state.busy = true;
  showError('');
  try {
    await request(`/api/admin/candidates/${id}/screening`, { method: 'PATCH', body: { status } });
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

async function toggleVoter(voter) {
  state.busy = true;
  showError('');
  try {
    await request(`/api/admin/voters/${voter.id}`, {
      method: 'PATCH',
      body: { active: !voter.is_active },
    });
    await loadAdminDashboard(false);
  } catch (error) {
    showError(error.message);
  } finally {
    state.busy = false;
    render();
  }
}

async function loadPublic() {
  try {
    const result = await request('/api/election');
    state.election = result.election;
    const session = await request('/api/voter/session');
    state.voter = session.voter ? session : null;
  } catch (error) {
    showError(error.message);
  }
  render();
}

async function loadAdminDashboard(renderAfter = true) {
  try {
    state.adminSetup = await request('/api/admin/setup-status');
    if (state.adminSetup.setup_required) {
      state.dashboard = null;
      state.admin = null;
      if (renderAfter) render();
      return;
    }
    const current = await request('/api/admin/session');
    if (!current.admin) {
      state.dashboard = null;
      state.admin = null;
      if (renderAfter) render();
      return;
    }
    state.dashboard = await request('/api/admin/election');
    state.admin = state.dashboard.admin;
    showError('');
  } catch (error) {
    if (error.status === 401) {
      state.dashboard = null;
      state.admin = null;
    } else {
      showError(error.message);
    }
  }
  if (renderAfter) render();
}

function formIsFocused() {
  const active = document.activeElement;
  return Boolean(
    active &&
    app.contains(active) &&
    (active.closest('form') || active.matches('input, textarea, select')),
  );
}

async function refreshPublicState() {
  const previousElection = JSON.stringify(state.election);
  const previousVoter = JSON.stringify(state.voter);
  try {
    const result = await request('/api/election');
    state.election = result.election;
    const session = await request('/api/voter/session');
    state.voter = session.voter ? session : null;
    if (previousElection !== JSON.stringify(state.election) || previousVoter !== JSON.stringify(state.voter)) {
      render();
    }
  } catch (error) {
    showError(error.message);
    render();
  }
}

async function refreshAdminState() {
  const previous = JSON.stringify({
    dashboard: state.dashboard,
    admin: state.admin,
    adminSetup: state.adminSetup,
    error: state.error,
  });
  await loadAdminDashboard(false);
  if (previous !== JSON.stringify({
    dashboard: state.dashboard,
    admin: state.admin,
    adminSetup: state.adminSetup,
    error: state.error,
  })) render();
}

function render() {
  const page = state.page === 'admin' ? renderAdmin() : renderPublic();
  app.replaceChildren(renderFrame(page));
}

setInterval(() => {
  if (state.busy || document.visibilityState === 'hidden' || formIsFocused()) return;
  if (state.page === 'admin') refreshAdminState();
  else refreshPublicState();
}, 30_000);

if (state.page === 'admin') loadAdminDashboard();
else loadPublic();
