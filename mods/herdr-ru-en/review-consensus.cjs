// node review-consensus.cjs 2 F1,F2 R1:F1=fix,F2=extra R2:F1=fix,F2=out
// Only transport identifiers and verdicts here. Evidence stays in the review.
function tally(count, findings, ...ballots) {
  if (!/^(?:[2-9]|10)$/.test(count)) throw Error("Expected 2 to 10 reviewers");
  const expected = Number(count);
  const votes = new Map();
  for (const id of (findings ?? "").split(",")) {
    if (!/^F[1-9]\d*$/.test(id) || votes.has(id)) throw Error("Expected unique finding IDs such as F1,F2");
    votes.set(id, new Map());
  }

  const seen = new Set();
  for (const ballot of ballots) {
    const header = /^R([1-9]|10):(.+)$/.exec(ballot);
    if (!header || Number(header[1]) > expected) throw Error("Invalid reviewer or ballot");
    const reviewer = header[1];
    if (seen.has(reviewer)) throw Error("Duplicate reviewer ballot");
    seen.add(reviewer);
    for (const token of header[2].split(",")) {
      const vote = /^(F[1-9]\d*)=(fix|extra|out|reject|unsure)$/.exec(token);
      if (!vote || !votes.has(vote[1])) throw Error("Invalid vote or unknown finding");
      const row = votes.get(vote[1]);
      if (row.has(reviewer)) throw Error("Duplicate vote for a finding");
      row.set(reviewer, vote[2]);
    }
  }

  const results = {};
  for (const [id, row] of votes) {
    const verdicts = new Set(row.values());
    if (row.size !== expected) results[id] = "incomplete";
    else if (verdicts.size !== 1 || verdicts.has("unsure")) results[id] = "disputed";
    else results[id] = [...verdicts][0];
  }
  return results;
}

module.exports = { tally };

if (require.main === module) {
  try {
    console.log(JSON.stringify(tally(...process.argv.slice(2))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
