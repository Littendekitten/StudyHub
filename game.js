// StudyCoins and leaderboard. The browser only shows them: the server (server/coins.py)
// picks the questions, grades them and writes the coins. Guests cannot earn any.
(function () {
  const DAILY_GOAL = 50;
  const day = (offset = 0) => {
    const d = new Date(); d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  let account = null, wallet = {}, entry = null, entryKnown = false, rows = [], round = null, message = '', busy = false;

  const streakNow = () => (wallet.lastDay === day() || wallet.lastDay === day(-1) ? wallet.streak || 0 : 0);
  function set(id, text) {
    const node = document.getElementById(id);
    if (node) node.textContent = text;
  }

  function renderBoard() {
    const join = document.getElementById('board-join');
    if (!join) return;
    join.classList.toggle('hidden', !account || !entryKnown || Boolean(entry));
    document.getElementById('board-leave').classList.toggle('hidden', !entry);
    set('board-note', message || (!account ? 'Gasten kunnen geen StudyCoins verdienen. Log in om mee te doen.'
      : entry ? `Je doet mee als ${entry.name}.` : 'Kies een bijnaam om mee te doen. Gebruik niet je echte naam.'));
    document.getElementById('board-list').replaceChildren(...rows.map((row, index) => {
      const item = document.createElement('li');
      if (row.id === account?.uid) item.className = 'me';
      const rank = document.createElement('span'); rank.textContent = ['🥇', '🥈', '🥉'][index] || index + 1;
      const name = document.createElement('strong'); name.textContent = row.name;
      const coins = document.createElement('span'); coins.textContent = `🪙 ${row.coins}`;
      item.append(rank, name, coins);
      return item;
    }));
  }

  function render() {
    const coins = wallet.coins || 0;
    const today = wallet.day === day() ? wallet.todayCoins || 0 : 0;
    document.getElementById('game-chip')?.classList.toggle('hidden', !account);
    document.getElementById('round-start')?.classList.toggle('hidden', !account);
    set('chip-coins', `🪙 ${coins}`);
    set('chip-streak', `🔥 ${streakNow()}`);
    set('goal-text', account ? `${Math.min(today, DAILY_GOAL)} / ${DAILY_GOAL} StudyCoins vandaag` : 'Log in om StudyCoins te verdienen');
    set('goal-streak', !account ? '' : streakNow() === 1 ? '1 dag op rij' : `${streakNow()} dagen op rij`);
    const fill = document.getElementById('goal-fill');
    if (fill) fill.style.width = `${account ? Math.min(100, today / DAILY_GOAL * 100) : 0}%`;
    renderBoard();
  }

  function popup(text) {
    const node = document.getElementById('coin-pop');
    node.textContent = text;
    node.classList.remove('hidden');
    setTimeout(() => node.classList.add('hidden'), 2200);
  }

  // Runs one server call at a time. Results are dropped if the account changed meanwhile.
  async function call(path, method, body, done) {
    if (!account || busy) return;
    busy = true;
    const owner = account.uid;
    set('round-status', 'Bezig… de server kan even moeten opstarten.');
    try {
      const data = await account.request(path, method, body);
      if (account?.uid === owner) { set('round-status', ''); done(data); }
    } catch (error) {
      console.warn(error);
      set('round-status', error instanceof TypeError ? 'De server is niet bereikbaar.' : error.message);
    }
    busy = false;
  }

  function showRound(data) {
    round = data;
    const form = document.getElementById('round-form');
    form.replaceChildren(...data.questions.map((item, i) => {
      const field = document.createElement('fieldset');
      const title = document.createElement('strong');
      title.textContent = `${i + 1}. ${item.q}`;
      field.append(title, ...item.options.map((option, n) => {
        const label = document.createElement('label');
        const radio = Object.assign(document.createElement('input'), { type: 'radio', name: `q${i}`, value: n });
        label.append(radio, option);
        return label;
      }));
      return field;
    }));
    const submit = Object.assign(document.createElement('button'), { type: 'submit', className: 'btn btn-emerald', textContent: 'Inleveren' });
    form.append(submit);
  }

  function showResults(data) {
    const form = document.getElementById('round-form');
    form.querySelectorAll('fieldset').forEach((field, i) => {
      field.disabled = true;
      field.classList.add(data.results[i].correct ? 'good' : 'bad');
      if (!data.results[i].correct) field.append(`Juiste antwoord: ${data.results[i].answer}`);
    });
    form.querySelector('[type=submit]').remove();
    round = null;
    const right = data.results.filter(result => result.correct).length;
    set('round-status', `${right} van de ${data.results.length} goed · +${data.gained} StudyCoins`);
    if (data.gained) popup(`🪙 +${data.gained} StudyCoins`);
  }

  window.studyHubGame = {
    useAccount(next) {
      if (account?.uid === next?.uid) { account = next; return; }
      account = next; wallet = {}; entry = null; entryKnown = false; rows = []; round = null; message = ''; busy = false;
      document.getElementById('round-form')?.replaceChildren();
      set('round-status', '');
      render();
    },
    receiveGame(data) { wallet = data || {}; render(); },
    receiveEntry(data) { entry = data; entryKnown = true; renderBoard(); },
    receiveBoard(list) { rows = list; renderBoard(); },
    boardError() { message = 'De ranglijst kan nu niet worden geladen.'; renderBoard(); }
  };

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-round]').forEach(button => {
      button.addEventListener('click', () => call('/api/coins/round', 'POST', { subject: button.dataset.round }, showRound));
    });
    document.getElementById('round-form')?.addEventListener('submit', event => {
      event.preventDefault();
      if (!round) return;
      const choices = round.questions.map((_, i) => {
        const picked = event.target.querySelector(`[name=q${i}]:checked`);
        return picked ? Number(picked.value) : -1;
      });
      call('/api/coins/submit', 'POST', { id: round.id, choices }, showResults);
    });
    document.getElementById('board-join')?.addEventListener('submit', event => {
      event.preventDefault();
      call('/api/coins/board', 'POST', { name: document.getElementById('board-name').value }, () => {});
    });
    document.getElementById('board-leave')?.addEventListener('click', () => call('/api/coins/board', 'DELETE', undefined, () => {}));
    document.getElementById('game-chip')?.addEventListener('click', () => document.getElementById('nav-board').click());
    render();
  });
})();
