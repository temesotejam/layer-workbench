import assert from "node:assert/strict";
import {COMMANDED_SPEED_BANDS,commandedSpeedBand,commandedSpeedLegend,COMMANDED_FAN_BANDS,commandedFanBand,commandedFanLegend} from "./gcode-speed-colors.mjs";
const cases=[
  [null,"unknown"],[undefined,"unknown"],[0,"unknown"],[-30,"unknown"],
  [NaN,"unknown"],[Infinity,"unknown"],["120","unknown"],
  [60,"slow"],[600,"slow"],[600.01,"medium"],[1500,"medium"],
  [1500.01,"fast"],[3000,"fast"],[3000.01,"very-fast"],
  [6000,"very-fast"],[6000.01,"highest"],[12000,"highest"],
];
for(const [rate,id] of cases)
  assert.equal(commandedSpeedBand(rate).id,id,String(rate));
assert.equal(new Set(COMMANDED_SPEED_BANDS.map(b=>b.id)).size,COMMANDED_SPEED_BANDS.length);
assert.ok(COMMANDED_SPEED_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedSpeedLegend(),/not measured/);
console.log("PASS: bounded modal G-code F speed palette, missing F and exact bucket boundaries");

const fanCases=[
  [null,"unknown"],[undefined,"unknown"],[NaN,"unknown"],[Infinity,"unknown"],
  ["0","unknown"],[-0.01,"unknown"],[100.01,"unknown"],
  [0,"off"],[0.01,"low"],[25,"low"],[25.01,"medium"],[50,"medium"],
  [50.01,"high"],[75,"high"],[75.01,"highest"],[100,"highest"],
];
for(const [value,id] of fanCases)assert.equal(commandedFanBand(value).id,id,String(value));
assert.equal(new Set(COMMANDED_FAN_BANDS.map(b=>b.id)).size,COMMANDED_FAN_BANDS.length);
assert.equal(new Set(COMMANDED_FAN_BANDS.map(b=>b.color)).size,COMMANDED_FAN_BANDS.length);
assert.ok(COMMANDED_FAN_BANDS.every(b=>/^#[0-9a-f]{6}$/.test(b.color)));
assert.match(commandedFanLegend(),/not measured/);
console.log("PASS: commanded part fan PWM palette, unknown distinct from off, exact bucket boundaries");
