// Non-executable audit of inherited OrcaSlicer v2.5.0 material settings.
// A filament preset can contain variant vectors of different lengths; these
// are NOT four physical nozzle values and must not be routed by filament_map.
export const ORCA_FILAMENT_MATERIAL_SOURCE=Object.freeze({
  repository:"OrcaSlicer/OrcaSlicer",
  commit:"40ecc66f78ed72dc368e0c1ebe40d77f00cc8a19",
  file:"src/libslic3r/PrintConfig.cpp"
});
const FIELDS=Object.freeze([
  {key:"nozzle_temperature",nativeType:"coInts",unit:"C",min:0},
  {key:"nozzle_temperature_initial_layer",nativeType:"coInts",unit:"C",min:0},
  {key:"filament_flow_ratio",nativeType:"coFloatsNullable",unit:"ratio",min:0,exclusive:true,nullable:true},
  {key:"filament_max_volumetric_speed",nativeType:"coFloats",unit:"mm3/s",min:0,exclusive:true},
  {key:"filament_diameter",nativeType:"coFloats",unit:"mm",min:0,exclusive:true}
]);
function parseNativeNumber(value,def) {
  if (def.nullable && value==="nil") return null;
  if ((typeof value!=="string" && typeof value!=="number") ||
      (typeof value==="string" && !/^(?:\d+)(?:\.\d+)?$/.test(value)))
    throw new Error("Invalid numeric material setting: "+def.key);
  const n=Number(value);
  if (!Number.isFinite(n) || (def.nativeType==="coInts" && !Number.isSafeInteger(n)) ||
      (def.exclusive ? n<=def.min : n<def.min) || (def.max!==undefined && n>def.max))
    throw new Error("Invalid numeric material setting: "+def.key);
  return n;
}
function inspectFields(profile,definitions) {
  if (!profile || profile.type!=="filament" || typeof profile.name!=="string" ||
      !profile.settings || typeof profile.settings!=="object" ||
      Array.isArray(profile.settings) || !profile.sourceByKey ||
      typeof profile.sourceByKey!=="object")
    throw new Error("Expected resolved full Orca filament profile");
  return definitions.map(def=>{
    const raw=profile.settings[def.key];
    if (raw===undefined)
      return {key:def.key,nativeType:def.nativeType,unit:def.unit,
        shape:"missing",length:0,source:null,rawValues:[],numericValues:[]};
    const shape=Array.isArray(raw)?"array":"scalar";
    const values=shape==="array"?raw:[raw];
    if (values.length===0 || values.length>64)
      throw new Error("Invalid material setting vector length: "+def.key);
    // Sparse arrays are not representable in valid upstream JSON.
    for(let i=0;i<values.length;i++)
      if(!Object.prototype.hasOwnProperty.call(values,i))
        throw new Error("Sparse material setting vector: "+def.key);
    return {key:def.key,nativeType:def.nativeType,unit:def.unit,
      shape,length:values.length,source:profile.sourceByKey[def.key]??null,
      rawValues:values.slice(),numericValues:values.map(v=>parseNativeNumber(v,def))};
  });
}
export function inspectOrcaFilamentMaterialVectors(profile) {
  const fields=inspectFields(profile,FIELDS);
  const present=fields.filter(f=>f.shape!=="missing");
  const arrayLengths=[...new Set(present.filter(f=>f.shape==="array").map(f=>f.length))].sort((a,b)=>a-b);
  return {profile:profile.name,source:ORCA_FILAMENT_MATERIAL_SOURCE,fields,
    arrayLengths,hasMixedArrayLengths:arrayLengths.length>1,
    scalarNativeVectorKeys:present.filter(f=>f.shape==="scalar").map(f=>f.key),
    // Native scalar shapes do occur in selected vendor JSON even where ConfigDef
    // declares vector options. Preserve them; don't silently expand/flatten.
    requiresNativeVariantResolution:true,usableForPrinting:false};
}

// Native bed-temperature options are coInts (PrintConfig.cpp:1342-1448).
// Zero explicitly denotes unsupported material/plate, not an absent value.
// Keep the two phases independent: do not infer variant pairing or defaults.
const BED_PLATES=Object.freeze([
  ["supertack","supertack_plate_temp",120,120],
  ["cool","cool_plate_temp",300,120],
  ["textured-cool","textured_cool_plate_temp",300,120],
  ["engineering","eng_plate_temp",300,300],
  ["hot","hot_plate_temp",300,300],
  ["textured","textured_plate_temp",300,300]
]);
export function inspectOrcaFilamentBedVectors(profile) {
  const definitions=BED_PLATES.flatMap(([,key,steadyMax,firstMax])=>[
    {key,nativeType:"coInts",unit:"C",min:0,max:steadyMax},
    {key:key+"_initial_layer",nativeType:"coInts",unit:"C",min:0,max:firstMax}
  ]);
  const fields=inspectFields(profile,definitions).map(field=>({...field,
    zeroUnsupportedIndices:field.numericValues.flatMap((v,i)=>v===0?[i]:[])}));
  return {profile:profile.name,source:ORCA_FILAMENT_MATERIAL_SOURCE,
    plates:BED_PLATES.map(([plateType],i)=>({plateType,otherLayers:fields[2*i],firstLayer:fields[2*i+1]})),
    requiresNativeVariantResolution:true,usableForPrinting:false};
}

// Read-only evidence for the native model exclusion list. Plater.cpp:4260-4270
// compares *labels*, not curr_bed_type serialized enum values. Keep the
// difference visible rather than silently translating legacy declarations.
const BED_MODEL_LABELS=Object.freeze({
  cool:"Smooth Cool Plate", engineering:"Engineering Plate",
  hot:"Smooth High Temp Plate", textured:"Textured PEI Plate",
  "textured-cool":"Textured Cool Plate", supertack:"Cool Plate (SuperTack)"
});
function bedPhaseEvidence(field) {
  if(field.shape==="missing")return "missing";
  if(field.zeroUnsupportedIndices.length===field.length)return "all-zero";
  if(field.zeroUnsupportedIndices.length)return "mixed-zero-positive";
  return "all-positive";
}
export function inspectOrcaModelBedEvidence(model,filament) {
  if(!model || model.type!=="machine_model" || model.machine_tech!=="FFF" ||
     typeof model.name!=="string" || !model.name)
    throw new Error("Expected FFF machine_model record");
  const raw=model.not_support_bed_type;
  // Bounded unquoted subset of the native C-style string list. Unsupported
  // escaping is refused; absent and explicitly empty declarations differ.
  if(raw!==undefined && (typeof raw!=="string" || raw.length>1024 ||
      /["\\\x00-\x1f]/.test(raw)))
    throw new Error("Unsupported model bed exclusion encoding");
  const labels=[...new Set((raw??"").split(";").filter(Boolean))].sort();
  const unmatchedLabels=labels.filter(label=>!Object.values(BED_MODEL_LABELS).includes(label));
  const bedReport=inspectOrcaFilamentBedVectors(filament);
  return {model:model.name,filament:filament.name,rawExclusions:raw??null,
    unmatchedLabels,plates:bedReport.plates.map(p=>{
      const label=BED_MODEL_LABELS[p.plateType];
      return {plateType:p.plateType,label,
        modelEvidence:labels.includes(label)?"explicitly-excluded":
          unmatchedLabels.length?"unresolved-exclusion":
          raw===undefined?"declaration-missing":"not-listed",
        firstLayerEvidence:bedPhaseEvidence(p.firstLayer),
        otherLayersEvidence:bedPhaseEvidence(p.otherLayers)};
    }),requiresNativeVariantResolution:true,usableForPrinting:false};
}

// Audit only explicit machine default declarations. Native Preset.cpp:1140
// also uses atoi and model-dependent fallbacks; do not emulate permissive
// parsing or infer an effective UI selection from a profile declaration.
const DEFAULT_BED_KEYS=Object.freeze([
  ["Cool Plate","cool"],["Engineering Plate","engineering"],
  ["High Temp Plate","hot"],["Textured PEI Plate","textured"],
  ["Textured Cool Plate","textured-cool"],["Supertack Plate","supertack"]
]);
export function inspectOrcaMachineDefaultBedEvidence(machine,model,filament) {
  if(!machine || machine.type!=="machine" || typeof machine.name!=="string" ||
     !machine.settings || typeof machine.settings!=="object" || Array.isArray(machine.settings) ||
     !machine.sourceByKey || typeof machine.sourceByKey!=="object")
    throw new Error("Expected resolved full Orca machine profile");
  const evidence=inspectOrcaModelBedEvidence(model,filament);
  if(machine.settings.printer_model!==model.name)
    throw new Error("Machine profile/model name mismatch");
  const raw=machine.settings.default_bed_type;
  if(raw!==undefined && (typeof raw!=="string" || raw.length>128 || /[\x00-\x1f]/.test(raw)))
    throw new Error("Invalid machine default bed declaration");
  const index=raw===undefined?-1:DEFAULT_BED_KEYS.findIndex(([key])=>key===raw);
  const legacy=typeof raw==="string" && /^[1-6]$/.test(raw);
  const plateType=index>=0?DEFAULT_BED_KEYS[index][1]:
    legacy?DEFAULT_BED_KEYS[Number(raw)-1][1]:null;
  return {machine:machine.name,model:model.name,filament:filament.name,
    rawDefault:raw??null,source:machine.sourceByKey.default_bed_type??null,
    declaration:raw===undefined?"missing":raw===""?"empty":
      index>=0?"explicit-enum":legacy?"explicit-legacy-index":"unresolved",
    plateType,plateEvidence:evidence.plates.find(p=>p.plateType===plateType)??null,
    requiresNativeSelectionResolution:true,requiresNativeVariantResolution:true,
    usableForPrinting:false};
}
