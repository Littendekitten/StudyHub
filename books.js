// "Mijn boeken": which subjects you follow, your textbook and your next test.
// Guests are saved on this device; signed-in users in users/{uid}/settings/study.
(function () {
  const SUBJECTS = {
    aardrijkskunde: { label: 'Aardrijkskunde', books: ['De Geo', 'BuiteNLand', 'Wereldwijs'] },
    wiskunde: { label: 'Wiskunde', books: ['Getal & Ruimte', 'Moderne Wiskunde'] },
    frans: { label: 'Frans', books: ['Grandes Lignes', "D'accord !", 'Libre Service'] }
  };
  const IDS = Object.keys(SUBJECTS);
  const defaults = () => ({ subjects: [...IDS], books: {}, testDates: {} });
  const clean = data => ({
    subjects: Array.isArray(data?.subjects) ? data.subjects.filter(id => IDS.includes(id)) : [...IDS],
    books: { ...(data?.books || {}) },
    testDates: { ...(data?.testDates || {}) }
  });

  let account = null;
  const key = () => `studyhub-books-${account?.uid || 'guest'}`;
  function readLocal() {
    try { return clean(JSON.parse(localStorage.getItem(key())) || defaults()); } catch { return defaults(); }
  }
  function writeLocal(data) {
    try { localStorage.setItem(key(), JSON.stringify(data)); } catch { /* storage unavailable */ }
  }
  let settings = readLocal();
  let dirty = false;

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function daysUntil(date) {
    if (!date) return null;
    const [y, m, d] = date.split('-').map(Number);
    const now = new Date();
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  }

  function renderHome() {
    IDS.forEach(id => {
      const meta = document.querySelector(`[data-meta="${id}"]`);
      if (!meta) return;
      meta.closest('.subject-card').classList.toggle('hidden', !settings.subjects.includes(id));
      const chips = [el('span', { textContent: settings.books[id] || 'Nog geen boek gekozen' })];
      const days = daysUntil(settings.testDates[id]);
      if (days !== null && days >= 0) {
        const text = days === 0 ? 'Toets vandaag' : days === 1 ? 'Toets morgen' : `Toets over ${days} dagen`;
        chips.push(el('span', { textContent: text, className: days <= 7 ? 'soon' : '' }));
      }
      meta.replaceChildren(...chips);
    });
  }

  function renderForm() {
    const list = document.getElementById('books-list');
    if (!list || dirty) return;
    list.replaceChildren(...IDS.map(id => {
      const follow = el('input', { type: 'checkbox', checked: settings.subjects.includes(id), name: 'follow' });
      const select = el('select', { name: 'book' }, el('option', { value: '', textContent: 'Kies je boek' }),
        ...[...SUBJECTS[id].books, 'Ander boek'].map(book => el('option', { value: book, textContent: book })));
      select.value = settings.books[id] || '';
      const date = el('input', { type: 'date', name: 'date', value: settings.testDates[id] || '' });
      const row = el('div', { className: 'book-row' },
        el('label', { className: 'book-subject' }, follow, SUBJECTS[id].label),
        el('label', {}, 'Boek', select),
        el('label', {}, 'Volgende toets', date));
      row.dataset.subject = id;
      return row;
    }));
  }

  function render() { renderHome(); renderForm(); }

  async function save() {
    const next = defaults();
    next.subjects = [];
    document.querySelectorAll('.book-row').forEach(row => {
      const id = row.dataset.subject;
      if (row.querySelector('[name=follow]').checked) next.subjects.push(id);
      next.books[id] = row.querySelector('[name=book]').value;
      next.testDates[id] = row.querySelector('[name=date]').value;
    });
    const status = document.getElementById('books-status');
    settings = next;
    dirty = false;
    writeLocal(next);
    render();
    if (!account) { status.textContent = 'Opgeslagen op dit apparaat. Log in om het overal te bewaren.'; return; }
    status.textContent = 'Opslaan…';
    try {
      await account.save(next);
      status.textContent = 'Opgeslagen in je account.';
    } catch (error) {
      console.warn('Boeken opslaan mislukt', error);
      status.textContent = 'Alleen op dit apparaat opgeslagen: opslaan in je account is mislukt.';
    }
  }

  window.studyHubBooks = {
    render,
    useAccount(next) {
      if (account?.uid === next?.uid) { account = next; return; }
      account = next;
      dirty = false;
      settings = readLocal();
      render();
    },
    receive(data) {
      if (!data) return;
      settings = clean(data);
      writeLocal(settings);
      render();
    }
  };

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('books-save')?.addEventListener('click', save);
    document.getElementById('books-list')?.addEventListener('input', () => {
      dirty = true;
      document.getElementById('books-status').textContent = 'Nog niet opgeslagen';
    });
    document.querySelectorAll('[data-go]').forEach(button => {
      button.addEventListener('click', () => document.getElementById(button.dataset.go === 'books' ? 'nav-books' : 'nav-home').click());
    });
    render();
  });
})();
