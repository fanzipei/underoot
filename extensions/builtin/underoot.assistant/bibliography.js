const header = /@([a-z]+)\s*([({])/gi;
const directives = new Set(['string', 'comment', 'preamble']);

function entries(text) {
  const result = [];
  // A balanced scan keeps braces, quoted titles, and adjacent entries intact.
  const records = new RegExp(header.source + '|%[^\\r\\n]*', 'gi');
  for (let match; (match = records.exec(text));) {
    if (!match[1]) continue;
    const braced = match[2] === '{';
    let depth = 0;
    let quoted = false;
    let end = records.lastIndex;
    for (; end < text.length; end++) {
      const char = text[end];
      if (char === '"' && depth === 0) quoted = !quoted;
      else if (char === '{') depth++;
      else if (char === '}' && depth > 0) depth--;
      else if (depth === 0 && !quoted && char === (braced ? '}' : ')')) break;
    }
    // Keep malformed libraries out of the automatic deletion workflow.
    if (end === text.length) return null;
    const fields = text.slice(records.lastIndex,end);
    records.lastIndex = end + 1;
    if (directives.has(match[1].toLowerCase())) continue;
    const key = fields.match(/^\s*([^,\s{}()]+)\s*,/)?.[1];
    if (key) result.push({key,from:match.index,to:end+1,fields});
  }
  return result;
}

export function bibliographyIndex(files) {
  const citations = new Set();
  const entriesByPath = new Map();
  const counts = new Map();
  let safe = true;
  for (const file of files) {
    if (/\.tex$/i.test(file.path)) {
      const text = file.content.replace(/(?<!\\)(?:\\\\)*%[^\r\n]*/g, ' ');
      const commands = text.matchAll(/\\(?:[a-z]*cite[a-z]*|bibentry|entrydata)\*?\s*((?:\s*(?:\[[^\]]*\]|\{[^{}]*\}))+)/gi);
      for (const command of commands) {
        for (const arg of command[1].matchAll(/\[[^\]]*\]|\{([^{}]*)\}/g)) {
          if (arg[1] === undefined) continue;
          for (const key of arg[1].split(',').map(value=>value.trim())) {
            if (key === '*' || /[\\#]/.test(key)) safe = false;
            citations.add(key);
          }
        }
      }
    } else if (/\.bib$/i.test(file.path)) {
      const records = entries(file.content);
      if (!records) { safe = false; continue; }
      entriesByPath.set(file.path,records);
      for (const entry of records) {
        counts.set(entry.key,(counts.get(entry.key) || 0)+1);
        // BibTeX/Biber can load a record indirectly through another record.
        for (const field of entry.fields.matchAll(/,\s*(crossref|xref|xdata|related|entryset|ids)\s*=\s*(?:\{([^{}]*)\}|"([^"]*)"|([^,\s]+))/gi)) {
          if (field[1].toLowerCase() === 'ids') citations.add(entry.key);
          const keys = field[2] ?? field[3];
          if (keys === undefined || /^\s*#/.test(entry.fields.slice(field.index + field[0].length))) safe = false;
          else for (const key of keys.split(',')) citations.add(key.trim());
        }
      }
    }
  }
  return {counts,entriesByPath,isUnused:key=>safe && counts.get(key)===1 && !citations.has(key)};
}
