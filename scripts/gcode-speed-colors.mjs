// Stable diagnostic 3D palette for modal G-code F values (mm/min).
// These are *commanded* speeds, not actual head velocity or print safety.
// Unknown/nonpositive F remains explicitly unclassified, never inferred.
export const COMMANDED_SPEED_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"F unknown",maxMmPerSecond:null,color:"#8e9aa8"}),
  Object.freeze({id:"slow",label:"≤ 10 mm/s",maxMmPerSecond:10,color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 10–25 mm/s",maxMmPerSecond:25,color:"#78cfaa"}),
  Object.freeze({id:"fast",label:"> 25–50 mm/s",maxMmPerSecond:50,color:"#f0d66e"}),
  Object.freeze({id:"very-fast",label:"> 50–100 mm/s",maxMmPerSecond:100,color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 100 mm/s",maxMmPerSecond:Infinity,color:"#dc7198"}),
]);
export function commandedSpeedBand(feedrateMmMin) {
  if(typeof feedrateMmMin!=="number" || !Number.isFinite(feedrateMmMin) || feedrateMmMin<=0)
    return COMMANDED_SPEED_BANDS[0];
  const speed=feedrateMmMin/60;
  return COMMANDED_SPEED_BANDS.slice(1).find(b=>speed<=b.maxMmPerSecond)
    ?? COMMANDED_SPEED_BANDS.at(-1);
}
export function commandedSpeedLegend() {
  return COMMANDED_SPEED_BANDS.map(b=>b.label).join(" · ")+
    " (modal F; commanded only, not measured)";
}

/** Diagnostic fixed PWM bands, not native palette or measured fan RPM. */
export const COMMANDED_FAN_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Fan unknown",color:"#8e9aa8"}),
  Object.freeze({id:"off",label:"0%",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–25%",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 25–50%",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 50–75%",color:"#f0d66e"}),
  Object.freeze({id:"highest",label:"> 75–100%",color:"#ff9a61"}),
]);
export function commandedFanBand(percent) {
  if(typeof percent!=="number" || !Number.isFinite(percent) || percent<0 || percent>100)
    return COMMANDED_FAN_BANDS[0];
  return COMMANDED_FAN_BANDS[percent===0?1:percent<=25?2:percent<=50?3:percent<=75?4:5];
}
export function commandedFanLegend() {
  return COMMANDED_FAN_BANDS.map(b=>b.label).join(" · ")+
    " (explicit part fan PWM; commanded only, not measured)";
}

// Fixed diagnostic temperature bands, not a material recommendation or measured heat.
export const COMMANDED_TEMPERATURE_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Temperature unknown",color:"#8e9aa8"}),
  Object.freeze({id:"off",label:"0 °C",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–150 °C",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 150–200 °C",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 200–250 °C",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 250–300 °C",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 300 °C",color:"#dc7198"}),
]);
export function commandedTemperatureBand(celsius) {
  if(typeof celsius!=="number" || !Number.isFinite(celsius) || celsius<0 || celsius>1000)
    return COMMANDED_TEMPERATURE_BANDS[0];
  return COMMANDED_TEMPERATURE_BANDS[celsius===0?1:celsius<=150?2:celsius<=200?3:celsius<=250?4:celsius<=300?5:6];
}
export function commandedTemperatureLegend() {
  return COMMANDED_TEMPERATURE_BANDS.map(b=>b.label).join(" · ")+
    " (explicit nozzle setpoint; commanded only, not measured)";
}

// Last explicit PA command, any target. Fixed diagnostic bands, not effective PA.
export const COMMANDED_PA_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"PA unknown",color:"#8e9aa8"}),
  Object.freeze({id:"zero",label:"0",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–0.02",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 0.02–0.05",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 0.05–0.1",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 0.1–0.2",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 0.2",color:"#dc7198"}),
]);
export function commandedPABand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<0 || value>1000)
    return COMMANDED_PA_BANDS[0];
  return COMMANDED_PA_BANDS[value===0?1:value<=0.02?2:value<=0.05?3:value<=0.1?4:value<=0.2?5:6];
}
export function commandedPALegend() {
  return COMMANDED_PA_BANDS.map(b=>b.label).join(" · ")+
    " (last PA command, any target; not effective per-tool PA or measured pressure)";
}

// Explicit slicer comment witnesses only; fixed diagnostic bands in mm.
export const ANNOTATED_WIDTH_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Width unknown",color:"#8e9aa8"}),
  Object.freeze({id:"low",label:"≤ 0.2 mm",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 0.2–0.4 mm",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 0.4–0.6 mm",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 0.6–0.8 mm",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 0.8 mm",color:"#dc7198"}),
]);
export function annotatedWidthBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<=0 || value>100)
    return ANNOTATED_WIDTH_BANDS[0];
  return ANNOTATED_WIDTH_BANDS[value<=0.2?1:value<=0.4?2:value<=0.6?3:value<=0.8?4:5];
}
export function annotatedWidthLegend() {
  return ANNOTATED_WIDTH_BANDS.map(b=>b.label).join(" · ")+
    " (explicit line width annotation; not inferred or measured bead geometry)";
}

// Explicit slicer comment witnesses only; fixed diagnostic bands in mm.
export const ANNOTATED_HEIGHT_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Height unknown",color:"#8e9aa8"}),
  Object.freeze({id:"low",label:"≤ 0.1 mm",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 0.1–0.2 mm",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 0.2–0.3 mm",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 0.3–0.4 mm",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 0.4 mm",color:"#dc7198"}),
]);
export function annotatedHeightBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<=0 || value>100)
    return ANNOTATED_HEIGHT_BANDS[0];
  return ANNOTATED_HEIGHT_BANDS[value<=0.1?1:value<=0.2?2:value<=0.3?3:value<=0.4?4:5];
}
export function annotatedHeightLegend() {
  return ANNOTATED_HEIGHT_BANDS.map(b=>b.label).join(" · ")+
    " (explicit layer height annotation; not inferred or measured bead geometry)";
}

// Fixed diagnostic bands for estimated commanded flow, never measured throughput.
export const NOMINAL_FLOW_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Flow unknown",color:"#8e9aa8"}),
  Object.freeze({id:"low",label:"≤ 2 mm³/s",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 2–5 mm³/s",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 5–10 mm³/s",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 10–20 mm³/s",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 20 mm³/s",color:"#dc7198"}),
]);
export function nominalFlowBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<=0)
    return NOMINAL_FLOW_BANDS[0];
  return NOMINAL_FLOW_BANDS[value<=2?1:value<=5?2:value<=10?3:value<=20?4:5];
}
export function nominalFlowLegend() {
  return NOMINAL_FLOW_BANDS.map(b=>b.label).join(" · ")+
    " (nominal linear-E flow; assumed diameter, commanded F, not measured)";
}

// Fixed bed-specific bands for explicit M140/M190 S setpoints.
// The bounds follow the local parser, not a material or printer recommendation.
export const COMMANDED_BED_TEMPERATURE_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Bed setpoint unknown",color:"#8e9aa8"}),
  Object.freeze({id:"off",label:"0 °C",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–40 °C",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 40–60 °C",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 60–80 °C",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 80–100 °C",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 100–300 °C",color:"#dc7198"}),
]);
export function commandedBedTemperatureBand(celsius) {
  if(typeof celsius!=="number" || !Number.isFinite(celsius) || celsius<0 || celsius>300)
    return COMMANDED_BED_TEMPERATURE_BANDS[0];
  return COMMANDED_BED_TEMPERATURE_BANDS[celsius===0?1:celsius<=40?2:celsius<=60?3:celsius<=80?4:celsius<=100?5:6];
}
export function commandedBedTemperatureLegend() {
  return COMMANDED_BED_TEMPERATURE_BANDS.map(b=>b.label).join(" · ")+
    " (explicit bed setpoint; commanded only, not measured)";
}

// Fixed bands for the last explicit unaddressed M221 S command.
// Distinguish unknown, zero, and exactly 100%; this is not nozzle throughput.
export const GLOBAL_FLOW_OVERRIDE_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Override unknown",color:"#8e9aa8"}),
  Object.freeze({id:"zero",label:"0%",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–90%",color:"#67b7dc"}),
  Object.freeze({id:"below",label:"> 90–< 100%",color:"#78cfaa"}),
  Object.freeze({id:"normal",label:"100%",color:"#f0d66e"}),
  Object.freeze({id:"above",label:"> 100–110%",color:"#ff9a61"}),
  Object.freeze({id:"high",label:"> 110–1000%",color:"#dc7198"}),
]);
export function globalFlowOverrideBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<0 || value>1000)
    return GLOBAL_FLOW_OVERRIDE_BANDS[0];
  return GLOBAL_FLOW_OVERRIDE_BANDS[value===0?1:value<=90?2:value<100?3:value===100?4:value<=110?5:6];
}
export function globalFlowOverrideLegend() {
  return GLOBAL_FLOW_OVERRIDE_BANDS.map(b=>b.label).join(" · ")+
    " (last explicit global M221 S; not effective per-tool flow or measured throughput)";
}

// Last explicit scalar M204 S only. These diagnostic bands do not model
// firmware clamping, separate print/travel limits, or achieved acceleration.
export const SCALAR_ACCELERATION_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Acceleration unknown",color:"#8e9aa8"}),
  Object.freeze({id:"low",label:"≤ 500 mm/s²",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 500–1000 mm/s²",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 1000–2500 mm/s²",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 2500–5000 mm/s²",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 5000 mm/s²",color:"#dc7198"}),
]);
export function scalarAccelerationBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<=0 || value>1_000_000)
    return SCALAR_ACCELERATION_BANDS[0];
  return SCALAR_ACCELERATION_BANDS[value<=500?1:value<=1000?2:value<=2500?3:value<=5000?4:5];
}
export function scalarAccelerationLegend() {
  return SCALAR_ACCELERATION_BANDS.map(b=>b.label).join(" · ")+
    " (last explicit scalar M204 S; not effective or measured acceleration)";
}

// Fixed visualization bands for the explicit chamber command, not measured
// chamber heat, heating time, or recommendations for a printer/material.
export const COMMANDED_CHAMBER_TEMPERATURE_BANDS=Object.freeze([
  Object.freeze({id:"unknown",label:"Chamber setpoint unknown",color:"#8e9aa8"}),
  Object.freeze({id:"zero",label:"0 °C",color:"#526bb8"}),
  Object.freeze({id:"low",label:"> 0–30 °C",color:"#67b7dc"}),
  Object.freeze({id:"medium",label:"> 30–45 °C",color:"#78cfaa"}),
  Object.freeze({id:"high",label:"> 45–60 °C",color:"#f0d66e"}),
  Object.freeze({id:"very-high",label:"> 60–80 °C",color:"#ff9a61"}),
  Object.freeze({id:"highest",label:"> 80–300 °C",color:"#dc7198"}),
]);
export function commandedChamberTemperatureBand(value) {
  if(typeof value!=="number" || !Number.isFinite(value) || value<0 || value>300)
    return COMMANDED_CHAMBER_TEMPERATURE_BANDS[0];
  return COMMANDED_CHAMBER_TEMPERATURE_BANDS[value===0?1:value<=30?2:value<=45?3:value<=60?4:value<=80?5:6];
}
export function commandedChamberTemperatureLegend() {
  return COMMANDED_CHAMBER_TEMPERATURE_BANDS.map(b=>b.label).join(" · ")+
    " (explicit chamber M141/M191 S setpoint; commanded only, not measured)";
}
