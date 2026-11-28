import pool from './db.mjs';

const REPLAY_FROM = '2026-01-01';
const MIN_HISTORY = 60;
const TRAILING_HISTORY = 90;
const RECENT_HISTORY = 30;

const PARAMETERS = {
  global: { decay: 0.9, eta: 0.25 },
  w1: { decay: 0.95, eta: 0.1 },
  w2: { decay: 0.9, eta: 0.1 },
  w3: { decay: 0.9, eta: 0.1 },
};

const combinations = (n, k) => {
  if (k < 0 || k > n) return 0;
  let result = 1;
  for (let index = 1; index <= k; index += 1) result = result * (n - k + index) / index;
  return result;
};

const randomHitProbability = (covered, picks) => covered && picks
  ? 1 - combinations(100 - covered, picks) / combinations(100, picks)
  : 0;

const percent = (value) => Math.round(Number(value || 0) * 1000) / 10;
const average = (rows, getter) => rows.length ? rows.reduce((sum, row) => sum + getter(row), 0) / rows.length : 0;

function wilsonLower(wins, total, z = 1.96) {
  if (!total) return 0;
  const rate = wins / total;
  const denominator = 1 + z * z / total;
  const centre = rate + z * z / (2 * total);
  const margin = z * Math.sqrt((rate * (1 - rate) + z * z / (4 * total)) / total);
  return (centre - margin) / denominator;
}

function expertFilter(scope) {
  if (scope === 'global') return () => true;
  const window = Number(scope.slice(1));
  return (expert) => expert.window === window;
}

function confidenceBeforePrediction(history) {
  const trailing = history.slice(-TRAILING_HISTORY);
  const recent = history.slice(-RECENT_HISTORY);
  const driftWindow = history.slice(-14);
  const wins = trailing.filter((row) => row.hit).length;
  const baseline = average(trailing, (row) => row.baseline);
  const lower = wilsonLower(wins, trailing.length);
  const recentLift = average(recent, (row) => Number(row.hit)) - average(recent, (row) => row.baseline);
  const drift = average(driftWindow, (row) => Number(row.hit) - row.baseline);
  const enoughHistory = trailing.length >= MIN_HISTORY;
  const issued = enoughHistory && lower > baseline && recentLift > 0 && drift >= 0;
  let reason = 'Chưa đủ 60 kỳ quá khứ để đánh giá ổn định.';
  if (enoughHistory && lower <= baseline) reason = 'Cận dưới 95% chưa vượt xác suất nền.';
  else if (enoughHistory && recentLift <= 0) reason = '30 kỳ gần nhất không còn lợi thế thực tế.';
  else if (enoughHistory && drift < 0) reason = '14 kỳ gần nhất đang có dấu hiệu suy giảm.';
  else if (issued) reason = 'Đủ điều kiện phát hành trước khi biết kết quả ngày này.';
  return {
    issued,
    reason,
    history: trailing.length,
    rate: trailing.length ? wins / trailing.length : 0,
    baseline,
    wilsonLower: lower,
    recentLift,
    drift,
  };
}

function makeLesson(row) {
  if (!row.issued) return row.confidence.reason;
  if (row.hit) return `Phát hành đúng: ${row.matched.join(', ')}. Chỉ kết quả này mới được dùng để cập nhật trọng số ngày kế tiếp.`;
  return 'Phát hành sai. Trừ điểm các nguồn tạo số đã bỏ lỡ và chỉ áp dụng bài học từ ngày kế tiếp.';
}

function summarize(rows) {
  const issued = rows.filter((row) => row.issued);
  const issuedWins = issued.filter((row) => row.hit).length;
  const shadowWins = rows.filter((row) => row.hit).length;
  const issuedBaseline = average(issued, (row) => row.baseline);
  const shadowBaseline = average(rows, (row) => row.baseline);
  const issuedRate = issued.length ? issuedWins / issued.length : 0;
  const shadowRate = rows.length ? shadowWins / rows.length : 0;
  let verdict = 'Chưa có tín hiệu đủ điều kiện phát hành trong khoảng đã chọn.';
  let status = 'neutral';
  if (issued.length && issuedRate > issuedBaseline) {
    verdict = 'Tín hiệu đã phát hành đang vượt xác suất nền, nhưng vẫn cần theo dõi theo thời gian.';
    status = 'positive';
  } else if (issued.length) {
    verdict = 'Tín hiệu đã phát hành chưa hiệu quả hơn xác suất nền; chưa nên áp dụng thực tế.';
    status = 'negative';
  }
  return {
    evaluated: rows.length,
    issued: issued.length,
    skipped: rows.length - issued.length,
    issuedWins,
    issuedRate: percent(issuedRate),
    issuedBaseline: percent(issuedBaseline),
    issuedExcess: percent(issuedRate - issuedBaseline),
    shadowWins,
    shadowRate: percent(shadowRate),
    shadowBaseline: percent(shadowBaseline),
    verdict,
    status,
  };
}

export async function calculatePrequentialVipResearch({ from, to, scope = 'global' }) {
  const filter = expertFilter(scope);
  const parameters = PARAMETERS[scope];
  const [snapshotResult, prizeResult] = await Promise.all([
    pool.query(`SELECT target_date::text AS date, vip_mode AS mode, window_size AS window,
        payload -> 'recommendation' -> 'targets' AS targets
      FROM vip_strategy_snapshots
      WHERE number_size = 2 AND target_date >= $1::date
      ORDER BY target_date, vip_mode, window_size`, [REPLAY_FROM]),
    pool.query(`SELECT draw_date::text AS date, numbers
      FROM lottery_prizes
      WHERE draw_date >= $1::date
      ORDER BY draw_date`, [REPLAY_FROM]),
  ]);

  const actualByDate = new Map();
  for (const row of prizeResult.rows) {
    if (!actualByDate.has(row.date)) actualByDate.set(row.date, new Set());
    for (const number of row.numbers || []) actualByDate.get(row.date).add(String(number).padStart(2, '0').slice(-2));
  }

  const snapshotsByDate = new Map();
  for (const row of snapshotResult.rows) {
    const targets = [...new Set((row.targets || []).map((number) => String(number).padStart(2, '0').slice(-2)))];
    const expert = { key: `${row.mode}-w${row.window}`, mode: row.mode, window: Number(row.window), targets };
    if (!targets.length || !filter(expert)) continue;
    if (!snapshotsByDate.has(row.date)) snapshotsByDate.set(row.date, []);
    snapshotsByDate.get(row.date).push(expert);
  }

  const days = new Map();
  for (const row of snapshotResult.rows) {
    if (!actualByDate.has(row.date)) continue;
    const experts = snapshotsByDate.get(row.date) || [];
    if (experts.length) days.set(row.date, { date: row.date, actual: actualByDate.get(row.date), experts });
  }

  const orderedDays = [...days.values()].sort((left, right) => left.date.localeCompare(right.date));
  const expertKeys = [...new Set([...snapshotsByDate.values()].flatMap((experts) => experts.map((expert) => expert.key)))];
  const logWeights = new Map(expertKeys.map((key) => [key, 0]));
  const replay = [];

  for (const day of orderedDays) {
    const previous = replay.at(-1);
    if (previous) {
      for (const expert of previous.experts) {
        const hit = expert.targets.some((target) => previous.actual.has(target));
        const missCost = previous.baseline < 1 ? previous.baseline / (1 - previous.baseline) : 1;
        const reward = hit ? 1 : -missCost;
        logWeights.set(expert.key, parameters.decay * (logWeights.get(expert.key) || 0) + parameters.eta * reward);
      }
    }

    const votes = new Map();
    for (const expert of day.experts) {
      const weight = Math.exp(Math.max(-20, Math.min(20, logWeights.get(expert.key) || 0)));
      for (const target of expert.targets) votes.set(target, (votes.get(target) || 0) + weight);
    }
    const rankedVotes = [...votes.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
    const targets = rankedVotes.slice(0, 2).map(([number]) => number);
    if (!targets.length) continue;

    const confidence = confidenceBeforePrediction(replay);
    const baseline = randomHitProbability(day.actual.size, targets.length);
    const matched = targets.filter((target) => day.actual.has(target));
    const leaders = day.experts
      .map((expert) => ({ key: expert.key, weight: Math.exp(Math.max(-20, Math.min(20, logWeights.get(expert.key) || 0))) }))
      .sort((left, right) => right.weight - left.weight)
      .slice(0, 3)
      .map((expert) => expert.key);
    const row = {
      date: day.date,
      targets,
      actual: day.actual,
      experts: day.experts,
      baseline,
      hit: matched.length > 0,
      matched,
      leaders,
      issued: confidence.issued,
      confidence,
    };
    row.lesson = makeLesson(row);
    replay.push(row);
  }

  const rows = replay.filter((row) => row.date >= from && row.date <= to).map((row) => ({
    date: row.date,
    targets: row.targets,
    issued: row.issued,
    hit: row.hit,
    matched: row.matched,
    baseline: percent(row.baseline),
    leaders: row.leaders,
    lesson: row.lesson,
    confidence: {
      history: row.confidence.history,
      trailingRate: percent(row.confidence.rate),
      baseline: percent(row.confidence.baseline),
      wilsonLower: percent(row.confidence.wilsonLower),
      recentLift: percent(row.confidence.recentLift),
      drift: percent(row.confidence.drift),
      reason: row.confidence.reason,
    },
  })).reverse();

  const last = replay.at(-1);
  if (last) {
    for (const expert of last.experts) {
      const hit = expert.targets.some((target) => last.actual.has(target));
      const missCost = last.baseline < 1 ? last.baseline / (1 - last.baseline) : 1;
      const reward = hit ? 1 : -missCost;
      logWeights.set(expert.key, parameters.decay * (logWeights.get(expert.key) || 0) + parameters.eta * reward);
    }
  }
  const latestActual = orderedDays.at(-1)?.date;
  const futureDate = latestActual
    ? [...snapshotsByDate.keys()].filter((date) => date > latestActual).sort()[0]
    : null;
  const futureExperts = futureDate ? snapshotsByDate.get(futureDate) : [];
  const futureVotes = new Map();
  futureExperts.forEach((expert) => {
    const weight = Math.exp(Math.max(-20, Math.min(20, logWeights.get(expert.key) || 0)));
    expert.targets.forEach((target) => futureVotes.set(target, (futureVotes.get(target) || 0) + weight));
  });
  const nextForecast = futureDate ? {
    date: futureDate,
    targets: [...futureVotes.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).slice(0, 2).map(([number]) => number),
    leaders: futureExperts.map((expert) => ({ key: expert.key, weight: Math.exp(Math.max(-20, Math.min(20, logWeights.get(expert.key) || 0))) })).sort((left, right) => right.weight - left.weight).slice(0, 3),
    issued: confidenceBeforePrediction(replay).issued,
    sourceThrough: latestActual,
  } : null;

  return {
    meta: {
      from,
      to,
      scope,
      replayFrom: REPLAY_FROM,
      parameters,
      minimumHistory: MIN_HISTORY,
      researchOnly: true,
      policy: 'Mỗi ngày chỉ dùng dự đoán và kết quả của các ngày trước. Kết quả ngày hiện tại chỉ được dùng để chấm điểm và cập nhật cho ngày kế tiếp.',
      warning: 'Đây là backtest local, không ghi đè VIP 1/VIP 2 và không tự động phát hành ra website.',
    },
    summary: summarize(replay.filter((row) => row.date >= from && row.date <= to)),
    nextForecast,
    rows,
  };
}
