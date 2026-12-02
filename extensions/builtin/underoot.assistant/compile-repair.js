import fs from 'node:fs';
import path from 'node:path';
import { compileProject } from '../../../server/compile.js';
import { projectDir, resolveInside } from '../../../server/paths.js';
import { digest, sourceFiles } from '../../../server/project-history.js';
import { flushProject } from '../../../server/collab.js';

const standardCommands = new Set([
  '\\textbf','\\textit','\\textrm','\\textsf','\\texttt','\\emph','\\underline',
  '\\section','\\subsection','\\subsubsection','\\paragraph','\\caption','\\label',
  '\\ref','\\pageref','\\cite','\\mathrm','\\mathbf','\\mathit','\\frac','\\sqrt',
]);
let activeChecks = 0;

export function isMinimalCommandRepair(before, after) {
  if (typeof after !== 'string' || !before || before === after) return false;
  for (const match of before.matchAll(/\\[A-Za-z]+/g)) {
    const start = match.index;
    if (before.slice(0,start) !== after.slice(0,start)) continue;
    const replacement = /^\\[A-Za-z]+/.exec(after.slice(start))?.[0];
    if (standardCommands.has(replacement) && match[0] !== replacement &&
        before.slice(start+match[0].length) === after.slice(start+replacement.length)) return true;
  }
  return false;
}

export async function verifyCompileRepair(project, item, engine, diagnostic) {
  if (!/Undefined control sequence/i.test(diagnostic) ||
      !isMinimalCommandRepair(item.before,item.after) ||
      !['latexmk','pdflatex','xelatex','lualatex'].includes(engine) || activeChecks >= 2) return false;
  let temp;
  activeChecks++;
  try {
    flushProject(project.id);
    const files = sourceFiles(project);
    const original = files.find(f=>f.path===item.path)?.buffer.toString('utf8');
    if (original?.slice(item.from,item.from+item.before.length)!==item.before) return false;
    const hashes = list=>JSON.stringify(list.map(f=>[f.path,digest(f.buffer)]));
    const before = hashes(files);
    temp = fs.mkdtempSync(projectDir('.underoot-repair-'));
    for (const file of files) {
      // Verification does not run project-supplied latexmk configuration.
      if (/(?:^|\/)\.?latexmkrc$/i.test(file.path)) continue;
      const target = resolveInside(temp,file.path);
      fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700});
      fs.writeFileSync(target,file.path===item.path
        ? original.slice(0,item.from)+item.after+original.slice(item.from+item.before.length)
        : file.buffer);
    }
    const result = await compileProject({projectId:path.basename(temp),mainFile:project.main_file,engine,timeout:25000});
    flushProject(project.id);
    return result.ok && before===hashes(sourceFiles(project));
  } catch {
    return false;
  } finally {
    if(temp) fs.rmSync(temp,{recursive:true,force:true});
    activeChecks--;
  }
}
