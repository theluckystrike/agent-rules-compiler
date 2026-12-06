import { describe, expect, it } from 'vitest';
import {
	GENERATED_MARKER,
	TRUNCATION_MARKER,
	applyLineEnding,
	compileMultiTarget,
	compileRules,
	computeDriftDiff,
	defaultOutputPathForTarget,
	detectLineEnding,
	estimateTokens,
	extractFrontmatter,
	extractInlineTags,
	formatCursorMdcFrontmatter,
	hasHiddenPathSegment,
	isManagedOutputPath,
	matchesProfile,
	matchesRuleSource,
	normalizeRuleBody,
	sortRuleNotes,
	stripFrontmatter,
	type RuleProfile,
	type RuleSourceNote,
} from '../src/compiler-core';

const SAMPLE_NOTES: RuleSourceNote[] = [
	{
		path: 'ADRs/002-testing.md',
		title: 'Testing Standards',
		content: '---\nagent_rule: true\nrule_priority: 5\nproject: core\n---\n# Testing\n- Run Vitest on pure modules.\n',
		tags: ['agent-rule/ts'],
	},
	{
		path: 'ADRs/001-architecture.md',
		title: 'Architecture Principles',
		content:
			'---\nagent_rule: true\nrule_priority: 10\nproject: core\n---\n## Core Rule\n- Keep pure TS core separate from Obsidian APIs.\n```md\n# Heading inside fence stays intact\n```\n',
		tags: ['agent-rule'],
	},
	{
		path: 'Notes/Random.md',
		title: 'Random Scratchpad',
		content: 'Just a scratch note with https://example.com/#agent-rule\n```\n#agent-rule\n```',
		tags: [],
	},
];

describe('token estimator and line endings', () => {
	it('returns 0 for empty or whitespace text and scales deterministically', () => {
		expect(estimateTokens('')).toBe(0);
		expect(estimateTokens('   \n\t ')).toBe(0);
		const short = estimateTokens('Keep strict mode enabled.');
		const long = estimateTokens('Keep strict mode enabled. '.repeat(20));
		expect(short).toBeGreaterThan(0);
		expect(long).toBeGreaterThan(short * 10);
	});

	it('detects and applies CRLF and LF line endings cleanly', () => {
		expect(detectLineEnding('a\r\nb\r\n')).toBe('\r\n');
		expect(detectLineEnding('a\nb\n')).toBe('\n');
		expect(applyLineEnding('a\nb\n', '\r\n')).toBe('a\r\nb\r\n');
		expect(applyLineEnding('a\r\nb\r\n', '\n')).toBe('a\nb\n');
	});
});

describe('frontmatter, tags, and source discovery', () => {
	it('extracts and strips YAML frontmatter including lists, booleans, and numbers', () => {
		const md = '---\nagent_rule: true\nrule_priority: 25\ntags:\n  - agent-rule\n  - backend\n---\n\nBody text.';
		const fm = extractFrontmatter(md);
		expect(fm.agent_rule).toBe(true);
		expect(fm.rule_priority).toBe(25);
		expect(fm.tags).toEqual(['agent-rule', 'backend']);
		expect(stripFrontmatter(md)).toBe('Body text.');
	});

	it('extracts inline tags while ignoring fenced code blocks, inline code, and URLs', () => {
		const md = [
			'Use #agent-rule and #agent-rule/ts for rules.',
			'Ignore `#fake-tag` and https://example.com/#url-tag.',
			'```md',
			'#ignored-in-fence',
			'```',
			'~~~',
			'#ignored-in-tilde',
			'~~~',
		].join('\n');
		expect(extractInlineTags(md)).toEqual(['agent-rule', 'agent-rule/ts']);
	});

	it('matches notes by frontmatter key, tag prefix, or folder', () => {
		const cfg = { frontmatterKey: 'agent_rule', tag: 'agent-rule', folder: 'Rules' };
		expect(matchesRuleSource(SAMPLE_NOTES[0]!, cfg)).toBe(true);
		expect(matchesRuleSource(SAMPLE_NOTES[2]!, cfg)).toBe(false);
		expect(
			matchesRuleSource(
				{ path: 'Rules/Style.md', title: 'Style', content: 'Prefer const.' },
				cfg,
			),
		).toBe(true);
	});

	it('scopes notes by Pro profile tag, folder, and frontmatter property', () => {
		const profile: RuleProfile = {
			id: 'p1',
			name: 'Core TS',
			tag: 'agent-rule/ts',
			folder: 'ADRs',
			propertyKey: 'project',
			propertyValue: 'core',
			outputDir: 'Repos/Core',
			targets: ['claude', 'cursor-mdc'],
			maxLines: 150,
			maxTokens: 1500,
			cursorGlobs: 'src/**/*.ts',
			cursorAlwaysApply: false,
		};
		expect(matchesProfile(SAMPLE_NOTES[0]!, profile)).toBe(true);
		expect(matchesProfile(SAMPLE_NOTES[1]!, profile)).toBe(false);
		expect(matchesProfile(SAMPLE_NOTES[2]!, profile)).toBe(false);
	});
});

describe('deterministic sorting, compilation, and budget truncation', () => {
	it('sorts notes by rule_priority descending, then title, then path', () => {
		const sorted = sortRuleNotes([SAMPLE_NOTES[0]!, SAMPLE_NOTES[1]!]);
		expect(sorted.map((n) => n.path)).toEqual(['ADRs/001-architecture.md', 'ADRs/002-testing.md']);
	});

	it('demotes H1/H2 outside code fences while keeping fenced headings intact', () => {
		const body = normalizeRuleBody(SAMPLE_NOTES[1]!.content);
		expect(body).toContain('### Core Rule');
		expect(body).toContain('# Heading inside fence stays intact');
	});

	it('compiles deterministic CLAUDE.md with wikilink attribution and preserves existing CRLF', () => {
		const res = compileRules([SAMPLE_NOTES[0]!, SAMPLE_NOTES[1]!], {
			target: 'claude',
			maxLines: 200,
			maxTokens: 2000,
			includeAttribution: true,
			existingContent: '# CLAUDE.md\r\nOld line\r\n',
		});
		expect(res.outputPath).toBe('CLAUDE.md');
		expect(res.content.includes('\r\n')).toBe(true);
		expect(res.content).toContain(`# CLAUDE.md\r\n${GENERATED_MARKER}`);
		expect(res.content).toContain('## Architecture Principles');
		expect(res.content).toContain('> Source: [[ADRs/001-architecture|Architecture Principles]]');
		expect(res.includedCount).toBe(2);
		expect(res.truncatedCount).toBe(0);
		expect(res.skippedCount).toBe(0);
	});

	it('truncates cleanly when maxLines or maxTokens budget is exceeded', () => {
		const longNote: RuleSourceNote = {
			path: 'ADRs/003-long.md',
			title: 'Long Guidelines',
			content:
				'---\nrule_priority: 20\n---\n' +
				Array.from({ length: 40 }, (_, i) => `- Rule number ${i + 1}: keep interfaces deterministic.`).join('\n'),
		};
		const res = compileRules([longNote, SAMPLE_NOTES[0]!], {
			target: 'agents',
			maxLines: 14,
			maxTokens: 1000,
			includeAttribution: true,
		});
		expect(res.lineCount).toBeLessThanOrEqual(14);
		expect(res.truncatedCount).toBe(1);
		expect(res.skippedCount).toBe(1);
		expect(res.content).toContain(TRUNCATION_MARKER);
	});
});

describe('Pro multi-target, Cursor .mdc frontmatter, drift diff, and loop guard', () => {
	it('formats valid Cursor .mdc YAML frontmatter', () => {
		const fm = formatCursorMdcFrontmatter({
			description: 'Core "TS" Rules',
			globs: '**/*.ts, **/*.tsx',
			alwaysApply: false,
		});
		expect(fm).toBe('---\ndescription: "Core \\"TS\\" Rules"\nglobs: "**/*.ts, **/*.tsx"\nalwaysApply: false\n---');
	});

	it('restricts Free compilation to primary target and allows 4 simultaneous targets on Pro', () => {
		const free = compileMultiTarget(
			[SAMPLE_NOTES[1]!],
			['claude', 'agents', 'cursor-mdc', 'gemini'],
			{ maxLines: 200, maxTokens: 2000, includeAttribution: true },
			false,
		);
		expect(free.map((r) => r.target)).toEqual(['claude']);

		const pro = compileMultiTarget(
			[SAMPLE_NOTES[1]!],
			['claude', 'agents', 'cursor-mdc', 'gemini'],
			{
				maxLines: 200,
				maxTokens: 2000,
				includeAttribution: true,
				cursorGlobs: '**/*.ts',
				cursorAlwaysApply: true,
			},
			true,
		);
		expect(pro.map((r) => r.outputPath)).toEqual([
			'CLAUDE.md',
			'AGENTS.md',
			'.cursor/rules/obsidian-rules.mdc',
			'GEMINI.md',
		]);
		expect(pro[2]!.content).toContain('globs: "**/*.ts"');
		expect(pro[2]!.content).toContain('alwaysApply: true');
	});

	it('computes accurate drift diff and ignores CRLF-only differences', () => {
		const existing = '# CLAUDE.md\r\n- Old rule\r\n- Keep me\r\n';
		const sameContentLf = '# CLAUDE.md\n- Old rule\n- Keep me\n';
		expect(computeDriftDiff(existing, sameContentLf).hasDrift).toBe(false);

		const updated = '# CLAUDE.md\n- Keep me\n- New rule\n';
		const diff = computeDriftDiff(existing, updated);
		expect(diff.hasDrift).toBe(true);
		expect(diff.removedLines).toBe(1);
		expect(diff.addedLines).toBe(1);
		expect(diff.unchangedLines).toBe(2);
	});

	it('detects managed output paths case-insensitively to prevent auto-recompile loops', () => {
		const managed = ['CLAUDE.md', defaultOutputPathForTarget('cursor-mdc', 'Repos/App', 'Backend API')];
		expect(isManagedOutputPath('claude.md', managed)).toBe(true);
		expect(isManagedOutputPath('Repos\\App\\.cursor\\rules\\backend-api.mdc', managed)).toBe(true);
		expect(isManagedOutputPath('ADRs/001-architecture.md', managed)).toBe(false);
	});

	it('detects hidden dotfolder segments, honors custom outputPathOverrides, and handles empty frontmatter + fenced truncation', () => {
		expect(hasHiddenPathSegment('.cursor/rules/obsidian-rules.mdc')).toBe(true);
		expect(hasHiddenPathSegment('Repos/App/.cursor/rules/api.mdc')).toBe(true);
		expect(hasHiddenPathSegment('docs/CLAUDE.md')).toBe(false);

		expect(extractFrontmatter('---\n---\nKeep body')).toEqual({});
		expect(stripFrontmatter('---\n---\nKeep body')).toBe('Keep body');

		const customOut = compileMultiTarget(
			[SAMPLE_NOTES[1]!],
			['claude', 'agents'],
			{ maxLines: 200, maxTokens: 2000, includeAttribution: false },
			true,
			{ 'docs/CLAUDE.md': '# CLAUDE.md\r\nOld\r\n' },
			{ claude: 'docs/CLAUDE.md' },
		);
		expect(customOut[0]!.outputPath).toBe('docs/CLAUDE.md');
		expect(customOut[0]!.content.includes('\r\n')).toBe(true);
		expect(customOut[1]!.outputPath).toBe('AGENTS.md');

		const fencedNote: RuleSourceNote = {
			path: 'ADRs/004-fence.md',
			title: 'Fence Rule',
			content: '```ts\nconst a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\nconst e = 5;\nconst f = 6;\n```',
		};
		const truncated = compileRules([fencedNote], {
			target: 'claude',
			maxLines: 10,
			maxTokens: 2000,
			includeAttribution: false,
		});
		expect(truncated.lineCount).toBeLessThanOrEqual(10);
		const fenceCount = (truncated.content.match(/```/g) ?? []).length;
		expect(fenceCount % 2).toBe(0);

		const tokenTruncated = compileRules([fencedNote, SAMPLE_NOTES[0]!], {
			target: 'claude',
			maxLines: 200,
			maxTokens: 60,
			includeAttribution: false,
		});
		expect(tokenTruncated.tokenCount).toBeLessThanOrEqual(60);
		expect(tokenTruncated.truncatedCount + tokenTruncated.skippedCount).toBeGreaterThan(0);

		const tieSorted = sortRuleNotes([
			{ path: 'b/Same.md', title: 'Same', content: 'x' },
			{ path: 'a/Same.md', title: 'Same', content: 'x' },
			{ path: 'z/Alpha.md', title: 'Alpha', content: 'x' },
		]);
		expect(tieSorted.map((n) => n.path)).toEqual(['z/Alpha.md', 'a/Same.md', 'b/Same.md']);
	});

	it('trims shared prefix and suffix in computeDriftDiff so large files with small edits keep accurate context', () => {
		const prefix = Array.from({ length: 400 }, (_, i) => `- Shared prefix rule ${i + 1}`);
		const suffix = Array.from({ length: 400 }, (_, i) => `- Shared suffix rule ${i + 1}`);
		const oldDoc = [...prefix, '- Old middle rule', ...suffix].join('\n');
		const newDoc = [...prefix, '- New middle rule', ...suffix].join('\n');

		const diff = computeDriftDiff(oldDoc, newDoc);
		expect(diff.hasDrift).toBe(true);
		expect(diff.unchangedLines).toBe(800);
		expect(diff.removedLines).toBe(1);
		expect(diff.addedLines).toBe(1);
	});

	it('does not leave stray closing fences when truncation pops an opening fence line', () => {
		const note: RuleSourceNote = {
			path: 'ADRs/005-boundary-fence.md',
			title: 'Boundary Fence',
			content: 'Line 1\nLine 2\n```ts\nconst x = 1;\nconst y = 2;\n```',
		};
		const res = compileRules([note], {
			target: 'cursor-mdc',
			maxLines: 14,
			maxTokens: 2000,
			includeAttribution: false,
			cursorGlobs: '**/*.ts',
		});
		expect(res.lineCount).toBeLessThanOrEqual(14);
		expect(res.content).toContain('alwaysApply: true');
		const fenceCount = (res.content.match(/```/g) ?? []).length;
		expect(fenceCount % 2).toBe(0);
	});
});
