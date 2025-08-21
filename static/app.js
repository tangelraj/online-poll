// app.js
const alertContainer = document.getElementById('alert-container');
const pollQuestionEl = document.getElementById('poll-question');
const optionsListEl = document.getElementById('options-list');
const totalVotesEl = document.getElementById('total-votes');
const statusEl = document.getElementById('status');
const refreshBtn = document.getElementById('refresh-btn');
const ctx = document.getElementById('resultsChart').getContext('2d');

let currentPoll = window.INITIAL_POLL || null;
let userVoted = (window.INITIAL_USER_VOTED === 'true');
let myChart = null;
let pollingInterval = null;

// helper: show bootstrap alert
function showAlert(message, type='info', timeout=4000) {
  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="alert alert-${type} alert-dismissible fade show" role="alert">
      ${message}
      <button type="button" class="btn-close" data-bs-dismiss="alert" aria-label="Close"></button>
    </div>`;
  alertContainer.appendChild(wrapper);
  if (timeout) {
    setTimeout(() => {
      try {
        const alertEl = wrapper.querySelector('.alert');
        bootstrap.Alert.getOrCreateInstance(alertEl).close();
      } catch(e){ /* ignore */ }
    }, timeout);
  }
}

// build chart (pie)
function buildChart(poll) {
  const labels = poll.options.map(o => o.text);
  const data = poll.options.map(o => o.votes);
  const colors = labels.map((_, i) => `hsl(${(i*60) % 360} 70% 60%)`);

  const cfg = {
    type: 'pie',
    data: {
      labels,
      datasets: [{ data, backgroundColor: colors }]
    },
    options: {
      responsive: true,
      plugins: {
        legend: { position: 'bottom' }
      }
    }
  };

  if (myChart) {
    // update
    myChart.data.labels = labels;
    myChart.data.datasets[0].data = data;
    myChart.data.datasets[0].backgroundColor = colors;
    myChart.update();
  } else {
    myChart = new Chart(ctx, cfg);
  }
}

// render options list (vote buttons)
function renderOptions(poll) {
  pollQuestionEl.textContent = poll.question;
  optionsListEl.innerHTML = '';

  poll.options.forEach(opt => {
    const row = document.createElement('div');
    row.className = 'd-flex justify-content-between align-items-center my-2 option-row';
    row.dataset.optionId = opt.id;

    const left = document.createElement('div');
    left.textContent = opt.text;

    const right = document.createElement('div');
    const btn = document.createElement('button');
    btn.className = 'btn btn-sm btn-primary vote-btn';
    btn.dataset.optionId = opt.id;
    btn.textContent = 'Vote';
    if (userVoted) {
      btn.disabled = true;
    }
    right.appendChild(btn);

    row.appendChild(left);
    row.appendChild(right);
    optionsListEl.appendChild(row);
  });
}

// fetch /api/poll to get full poll
async function fetchPoll() {
  setStatus('Loading poll…');
  try {
    const res = await fetch('/api/poll', { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load poll');
    const data = await res.json();
    currentPoll = data;
    userVoted = !!data.user_voted;
    renderOptions(currentPoll);
    buildChart(currentPoll);
    totalVotesEl.textContent = currentPoll.total_votes;
    setStatus(''); 
  } catch (err) {
    console.error(err);
    showAlert('Could not fetch poll. See console.', 'danger');
    setStatus('Error loading poll');
  }
}

// fetch /api/results (used by periodic polling)
async function fetchResults() {
  try {
    const res = await fetch('/api/results', { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load results');
    const data = await res.json();
    currentPoll = data;
    userVoted = !!data.user_voted;
    buildChart(data);
    totalVotesEl.textContent = data.total_votes;
    // disable vote buttons if user already voted
    document.querySelectorAll('.vote-btn').forEach(b => b.disabled = userVoted);
  } catch (err) {
    console.error(err);
  }
}

// send a vote
async function submitVote(optionId, btnEl) {
  btnEl.disabled = true;
  const originalText = btnEl.textContent;
  btnEl.innerHTML = `<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Voting`;
  try {
    const res = await fetch('/api/vote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ option_id: Number(optionId) })
    });

    const data = await res.json();

    if (res.status === 409 && data.error === 'already_voted') {
      // double vote attempted
      showAlert(data.message || 'You already voted in this poll', 'warning');
      userVoted = true;
      document.querySelectorAll('.vote-btn').forEach(b => b.disabled = true);
      return;
    } else if (!res.ok) {
      showAlert(data.error || 'Vote failed', 'danger');
      return;
    }

    // success — update UI from returned data
    currentPoll = data;
    userVoted = true;
    renderOptions(currentPoll);
    buildChart(currentPoll);
    totalVotesEl.textContent = currentPoll.total_votes;
    showAlert('Thanks — your vote was recorded', 'success');
  } catch (err) {
    console.error(err);
    showAlert('Network error while voting', 'danger');
  } finally {
    btnEl.disabled = true;
    btnEl.textContent = originalText;
  }
}

function setStatus(s) {
  statusEl.textContent = s;
}

// event delegation for vote buttons
optionsListEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.vote-btn');
  if (!btn) return;
  const optionId = btn.dataset.optionId;
  if (!optionId) return;
  if (userVoted) {
    showAlert('You already voted in this poll', 'warning');
    document.querySelectorAll('.vote-btn').forEach(b => b.disabled = true);
    return;
  }
  submitVote(optionId, btn);
});

// refresh button
refreshBtn.addEventListener('click', fetchResults);

// initial load
document.addEventListener('DOMContentLoaded', () => {
  if (window.INITIAL_POLL) {
    // use server-rendered content immediately, then fetch fresh
    currentPoll = window.INITIAL_POLL;
    userVoted = (window.INITIAL_USER_VOTED === 'true');
    renderOptions(currentPoll);
    buildChart(currentPoll);
    totalVotesEl.textContent = currentPoll.total_votes;
  }
  // fetch fresh poll from server and start polling for results
  fetchPoll();
  pollingInterval = setInterval(fetchResults, 5000);
});
