#!/usr/bin/env node
'use strict';
const fs = require('node:fs');

function out(key, value) {
  const line = String(key) + '=' + String(value ?? '').replace(/[\r\n]/g, ' ');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, line + '\n');
  console.log(line);
}
function info(message) { console.log('[daily-maintenance] ' + message); }
function norm(value) { return String(value || '').toLocaleLowerCase().replace(/\s+/g, ' ').trim(); }

function matchingBracket(source, open) {
  let depth = 0, quote = '', escaped = false;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '{' || ch === '(') depth++;
    else if (ch === ']' || ch === '}' || ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  throw new Error('Unclosed bracket at offset ' + open);
}

function arraySpan(source, marker, from = 0) {
  const at = source.indexOf(marker, from);
  if (at < 0) throw new Error('Missing array marker: ' + marker);
  const open = source.indexOf('[', at + marker.length);
  if (open < 0) throw new Error('Missing array opening bracket: ' + marker);
  return { open, close: matchingBracket(source, open), markerAt: at };
}

function splitTopLevelItems(source, open, close) {
  const items = [];
  let start = open + 1, depth = 0, quote = '', escaped = false;
  for (let i = open + 1; i < close; i++) {
    const ch = source[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '{' || ch === '(') depth++;
    else if (ch === ']' || ch === '}' || ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      const item = source.slice(start, i).trim();
      if (item) items.push(item);
      start = i + 1;
    }
  }
  const last = source.slice(start, close).trim();
  if (last) items.push(last);
  return items;
}

function parseItems(source, span) {
  return splitTopLevelItems(source, span.open, span.close).map(raw => {
    try { return JSON.parse(raw.replace(/,\s*$/, '')); }
    catch { return { __raw: raw }; }
  });
}

function insertArrayItem(source, span, item) {
  const before = source.slice(span.open + 1, span.close).trimEnd();
  const separator = before.length === 0 || before.endsWith(',') ? '' : ',';
  return source.slice(0, span.close) + separator + JSON.stringify(item) + source.slice(span.close);
}

function questionText(item, kind) {
  if (kind === 'vocabulary') return item && item.en || '';
  if (kind === 'english-listening') return item && item.question || '';
  if (kind === 'social-row6') return Array.isArray(item) ? item[1] || '' : '';
  if (kind === 'japanese-case' || kind === 'db-question') return item && item.q || '';
  if (Array.isArray(item)) {
    if (kind === 'biology-row6' || kind === 'science-row5') return item[1] || '';
    return item[0] || '';
  }
  return '';
}
function validateOptions(options) {
  if (!Array.isArray(options) || options.length !== 4 || options.some(x => typeof x !== 'string' || !x.trim())) {
    throw new Error('Generated question must have exactly four non-empty options.');
  }
  const normalized = options.map(norm);
  if (new Set(normalized).size !== 4) throw new Error('Generated question options must be unique.');
}
function validateIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index > 3) throw new Error('Answer index must be 0, 1, 2, or 3.');
}

function validateLinkedCommonSet(generated, existingPrompts = [], existingStimuli = [], stimulusIndex = 0) {
  if (!generated || !generated.stimulus || typeof generated.stimulus !== 'object') throw new Error('Common-test set must include a stimulus object.');
  const title = String(generated.stimulus.title || '').trim();
  const text = String(generated.stimulus.text || '').trim();
  if (!title || title.length > 120 || !text || text.length > 2600) throw new Error('Invalid common-test stimulus title or text.');
  if (/[<>]/.test(title) || /[<>]/.test(text)) throw new Error('Common-test stimulus must be plain text; HTML markup is not allowed.');
  const normalizedTitle = norm(title);
  const normalizedText = norm(text);
  if (existingStimuli.some(item => norm(item && item.title) === normalizedTitle || norm(item && item.text) === normalizedText)) throw new Error('Common-test stimulus is duplicated.');
  if (!Array.isArray(generated.questions) || generated.questions.length < 3 || generated.questions.length > 5) throw new Error('Common-test set must contain 3 to 5 linked subquestions.');
  const seen = new Set(existingPrompts.map(norm).filter(Boolean));
  const questions = generated.questions.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid common-test subquestion at index ' + index + '.');
    const question = String(item.question || '').trim();
    const explanation = String(item.explanation || '').trim();
    if (!question || question.length > 500 || !explanation || explanation.length > 600) throw new Error('Common-test subquestion requires a prompt and explanation.');
    validateOptions(item.options);
    if (/[<>]/.test(question) || /[<>]/.test(explanation) || item.options.some(option => /[<>]/.test(option))) throw new Error('Common-test question fields must be plain text; HTML markup is not allowed.');
    const key = norm(question);
    if (seen.has(key)) throw new Error('Common-test subquestion is duplicated: ' + question.slice(0, 100));
    seen.add(key);
    validateIndex(item.answerIndex);
    return [question, item.options.map(x => String(x).trim()), item.answerIndex, explanation, stimulusIndex];
  });
  return { stimulus: { title, text, table: '' }, questions };
}

function insertArrayItems(source, span, items) {
  if (!items.length) return source;
  const before = source.slice(span.open + 1, span.close).trimEnd();
  const separator = before.length === 0 || before.endsWith(',') ? '' : ',';
  const insertion = separator + items.map(item => JSON.stringify(item)).join(',');
  return source.slice(0, span.close) + insertion + source.slice(span.close);
}

function writesEnabled(value) { return value === 'true'; }

function targetFor(repo, day) {
  // Add only to explicit, schema-aware targets. Common-test sets are appended as a
  // complete stimulus plus linked subquestions, never as lone orphaned subquestions.
  const rotation = [
    { repo: 'pass-juken-academy2026/english-study', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/english-study', target: { file: 'index.html', kind: 'vocabulary', marker: 'const vocab=' } },
    { repo: 'pass-juken-academy2026/math-juken-saitama', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/junior-japanese', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/junior-science', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/junior-social-studies', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/highschool-japanese', target: { file: 'index.html', kind: 'japanese-case' } },
    { repo: 'pass-juken-academy2026/highschool-science', target: { file: 'index.html', kind: 'biology-row4', marker: 'qs:' } },
    { repo: 'pass-juken-academy2026/highschool-information', target: { file: 'index.html', kind: 'db-question' } },
    { repo: 'pass-juken-academy2026/highschool-math', target: { file: 'practice.html', kind: 'practice-row4', marker: 'const BANK=' } },
    { repo: 'pass-juken-academy2026/highschool-math', target: { file: 'practice.html', kind: 'linked-common-set', marker: 'const COMMON_TEST=', stimuliMarker: 'const COMMON_STIMULI=' } },
    { repo: 'pass-juken-academy2026/highschool-social-studies', target: { file: 'practice.html', kind: 'practice-row4', marker: 'const BANK=' } },
    { repo: 'pass-juken-academy2026/highschool-social-studies', target: { file: 'practice.html', kind: 'linked-common-set', marker: 'const COMMON_TEST=', stimuliMarker: 'const COMMON_STIMULI=' } }
  ];
  const selected = rotation[Math.abs(Number(day) || 0) % rotation.length];
  return selected && repo === selected.repo ? selected.target : null;
}

function extractDb(source) {
  const marker = 'const DB=';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error('Could not locate the existing DB object.');
  const jsonStart = start + marker.length;
  const end = source.indexOf(',key=', jsonStart);
  if (end < 0) throw new Error('Could not locate the end of the DB object.');
  const db = JSON.parse(source.slice(jsonStart, end));
  return { db, questionSpan: arraySpan(source, '"questions":[', jsonStart) };
}

function japaneseQuestionSpan(source, day) {
  const marker = 'const JAPANESE_COMMON_CASES=';
  const start = source.indexOf(marker);
  if (start < 0) throw new Error('Could not locate Japanese common-test cases.');
  const end = source.indexOf('function start(', start);
  const section = source.slice(start, end > start ? end : source.length);
  const matches = [...section.matchAll(/questions\s*:\s*\[/g)];
  if (!matches.length) throw new Error('No Japanese common-test question arrays found.');
  const chosen = matches[day % matches.length];
  const open = start + chosen.index + chosen[0].lastIndexOf('[');
  return { open, close: matchingBracket(source, open), caseCount: matches.length };
}
function decodeQuoted(value) {
  try { return JSON.parse('"' + value + '"'); } catch { return value; }
}

function reviewPayload(kind, item, relatedStimulus = null) {
  if (kind === 'vocabulary') return { englishWord: item.en, japaneseMeaning: item.jp, distractors: item.distractors, level: item.level };
  if (kind === 'db-question') return { topic: item.topic, question: item.q, options: item.options, answerIndex: item.a, explanation: item.ex };
  if (kind === 'japanese-case') return { passage: relatedStimulus, question: item.q, options: item.c, answerIndex: item.a, explanation: item.e };
  if (kind === 'english-listening') return { title: item.title, transcript: item.audioText, question: item.question, options: item.options, correctAnswer: item.answer, explanation: item.explain };
  if (kind === 'biology-row6') return { question: item[1], options: item[2], answerIndex: item[3], explanation: item[4], stimulus: item[5] };
  if (kind === 'biology-row4' || kind === 'practice-row4') return { question: item[0], options: item[1], answerIndex: item[2], explanation: item[3], stimulus: relatedStimulus };
  if (kind === 'science-row5') return { question: item[1], options: item[2], answerIndex: item[3], explanation: item[4], stimulus: relatedStimulus };
  if (kind === 'social-row6') return { topic: item[0], question: item[1], options: item[2], answerIndex: item[3], explanation: item[4], category: item[5], stimulus: relatedStimulus };
  if (kind === 'stimulus-row5' || kind === 'math-row5') return { question: item[0], options: item[1], answerIndex: item[2], explanation: item[3], stimulus: relatedStimulus };
  return item;
}

function assertReviewApproved(review) {
  if (!review || review.approved !== true || !Array.isArray(review.issues) || review.issues.length > 0 || typeof review.summary !== 'string' || !review.summary.trim()) {
    const issues = review && Array.isArray(review.issues) ? review.issues.map(String).slice(0, 5).join('; ') : 'review response was incomplete';
    throw new Error('Independent content review did not approve the candidate: ' + issues);
  }
  return true;
}

function chooseLowestTopic(db) {
  const topics = Array.isArray(db.topics) ? db.topics : [];
  const questions = Array.isArray(db.questions) ? db.questions : [];
  if (!topics.length) throw new Error('No existing topics in DB.');
  const counts = topics.map(t => ({ name: t.name, count: questions.filter(q => q.topic === t.name).length }));
  counts.sort((a, b) => a.count - b.count);
  return counts[0].name;
}

async function main() {
  const repo = process.env.TARGET_REPOSITORY || process.env.GITHUB_REPOSITORY || '';
  const date = new Date().toISOString().slice(0, 10);
  const day = Number(date.replace(/-/g, '')) || 0;
  const target = targetFor(repo, day);
  info('Free-only validation mode. Paid API generation/review code has been removed.');
  if (target) info('A question bank target exists for ' + target.kind + ', but automated generation is permanently disabled.');
  else info(repo + ' has no question bank targeted for automated additions.');
  out('changed', 'false');
  out('summary', 'Free-only validation mode: paid API generation/review removed; no repository writes performed.');
}
if (require.main === module) {
  main().catch(error => {
    console.error('[daily-maintenance] ' + (error && error.stack || error));
    out('changed', 'false'); out('summary', 'Maintenance failed: ' + (error && error.message || error));
    process.exitCode = 1;
  });
}

module.exports = { targetFor, validateOptions, validateIndex, validateLinkedCommonSet, insertArrayItems, assertReviewApproved, reviewPayload, questionText, norm, writesEnabled };
