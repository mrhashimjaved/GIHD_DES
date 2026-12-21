const waves = { t0: "pre", t1: "post" };
const routes = { ease: "EASE", mmf_boys: "MM&F boys", mmf_girls: "MM&F girls" };
const epoch = Date.UTC(1582, 9, 14);
let layoutsPromise;
const dictionaries = new Map();

function valueFor(record, field) {
  const data = { ...record.record_data, ...record.numeric_data };
  if (field.name === "Serial_No") return record.serial_no;
  if (field.name === "Class") {
    return data[`${record.wave}_Class_Num`] ?? data[`${record.wave}_Class_Section`]?.match(/^\s*\d+/)?.[0];
  }
  if (field.name === "Section") {
    return data[`${record.wave}_Section`] ?? data[`${record.wave}_Class_Section`]?.match(/[-/ ]\s*([A-Za-z]+)\s*$/)?.[1];
  }
  return data[`${record.wave}_${field.name}`] ?? data[field.name];
}

function numericValue(value, field) {
  if (value === null || value === undefined || value === "") return -Number.MAX_VALUE;
  if (field.date) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
      throw new Error(`Invalid date for ${field.name} in SPSS export.`);
    }
    return (Date.parse(`${value}T00:00:00Z`) - epoch) / 1000;
  }
  if (typeof value !== "number" && (typeof value !== "string" || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim()))) {
    throw new Error(`Invalid number for ${field.name} in SPSS export.`);
  }
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Invalid number for ${field.name} in SPSS export.`);
  return number;
}

export function writeSpss(dictionary, layout, records) {
  const header = new Uint8Array(dictionary.slice(0));
  if (String.fromCharCode(...header.slice(0, 4)) !== "$FL2") throw new Error("Invalid SPSS template.");
  new DataView(header.buffer).setInt32(80, records.length, true);
  const cases = new Uint8Array(layout.caseSize * records.length);
  cases.fill(32);
  const view = new DataView(cases.buffer);
  const encoder = new TextEncoder();
  for (let i = 0; i < records.length; i++) {
    for (const field of layout.fields) {
      const value = valueFor(records[i], field);
      const base = i * layout.caseSize;
      if (!field.width) {
        view.setFloat64(base + field.offset, numericValue(value, field), true);
      } else if (value !== null && value !== undefined && value !== "") {
        const bytes = encoder.encode(String(value));
        if (bytes.length > field.width) throw new Error(`${field.name} exceeds the SPSS template width of ${field.width} bytes.`);
        let position = 0;
        for (const [offset, capacity] of field.segments) {
          const part = bytes.subarray(position, position + capacity);
          cases.set(part, base + offset);
          position += part.length;
        }
      }
    }
  }
  return new Blob([header, cases], { type: "application/octet-stream" });
}

export async function buildSpssFiles(records) {
  layoutsPromise ??= fetch(new URL("../spss-templates/layout.json", import.meta.url))
    .then((response) => { if (!response.ok) throw new Error("SPSS layouts could not be loaded."); return response.json(); });
  const layouts = await layoutsPromise;
  const groups = new Map();
  for (const record of records) {
    const key = `${record.wave}-${record.route}`;
    if (!waves[record.wave] || !routes[record.route] || !["A", "B"].includes(record.stream) || !layouts[key]) {
      throw new Error("An entry has an unsupported SPSS route, wave or stream.");
    }
    const group = `${key}-${record.stream}`;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(record);
  }
  const output = [];
  for (const [group, rows] of groups) {
    const [wave, ...rest] = group.split("-");
    const stream = rest.pop();
    const route = rest.join("-");
    const key = `${wave}-${route}`;
    if (!dictionaries.has(key)) {
      dictionaries.set(key, fetch(new URL(`../spss-templates/${key}.sav`, import.meta.url))
        .then((response) => { if (!response.ok) throw new Error(`SPSS template ${key} could not be loaded.`); return response.arrayBuffer(); }));
    }
    const dictionary = await dictionaries.get(key);
    output.push([`SPSS · ${waves[wave]} ${routes[route]} · Stream ${stream}`,
      `nsmhp_${waves[wave]}_${route}_stream_${stream.toLowerCase()}.sav`, writeSpss(dictionary, layouts[key], rows)]);
  }
  return output;
}
