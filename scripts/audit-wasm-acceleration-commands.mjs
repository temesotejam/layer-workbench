// CI-only command witness, not firmware simulation or physical acceleration.
// Exact print acceleration output forms from pinned v2.5.0 GCodeWriter.cpp.
export function countPrintAccelerationCommands(code) {
  if (typeof code !== 'string' || code.length > 20_000_000)
    throw new Error('Invalid acceleration witness input');
  const counts = new Map();
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.split(';', 1)[0].trim();
    // Do not treat travel-only M204 T, machine limits, metadata or comments as print commands.
    let match = /^M204\s+[PS](\d+)\s*$/i.exec(line);
    if (!match)
      match = /^SET_VELOCITY_LIMIT\s+ACCEL=(\d+)(?:\s+(?:ACCEL_TO_DECEL|MINIMUM_CRUISE_RATIO|SQUARE_CORNER_VELOCITY)=\d+(?:\.\d+)?)*\s*$/i.exec(line);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isSafeInteger(value) || value <= 0) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a - b));
}

export function auditAccelerationCommandPair(baseline, changed, before, after) {
  if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) ||
      before <= 0 || after <= 0 || before === after)
    throw new Error('Expected distinct positive integer diagnostic targets');
  const a = countPrintAccelerationCommands(baseline);
  const b = countPrintAccelerationCommands(changed);
  // At least two occurrences each: a single startup command is insufficient.
  return {
    baseline_expected_count: a[before] ?? 0,
    changed_expected_count: b[after] ?? 0,
    baseline_other_count: a[after] ?? 0,
    changed_other_count: b[before] ?? 0,
    matches: (a[before] ?? 0) >= 2 && (b[after] ?? 0) >= 2 &&
      !a[after] && !b[before],
    physical_acceleration_verified: false,
    role_modal_attribution_verified: false,
    native_parity_verified: false,
  };
}
