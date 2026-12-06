// Pure TypeScript core for Agent Rules Compiler.
// Zero Obsidian runtime dependencies so every algorithm is deterministic and directly unit-testable.

export type RuleTargetKind = 'claude' | 'agents' | 'cursor-mdc' | 'gemini';
export type FreeRuleTargetKind = 'claude' | 'agents';

export interface RuleSourceNote {
	path: string;
	title: string;
	content: string;
	frontmatter?: Record<string, unknown>;
	tags?: string[];
	mtime?: number;
}

export interface RuleMatchConfig {
	frontmatterKey: string;
	tag: string;
	folder: string;
}

export interface RuleProfile {
	id: string;
	name: string;
	tag: string;
	folder: string;
	propertyKey: string;
	propertyValue: string;
	outputDir: string;
	targets: RuleTargetKind[];
	maxLines: number;
	maxTokens: number;
	cursorGlobs: string;
	cursorAlwaysApply: boolean;
}

export interface CompileOptions {
	target: RuleTargetKind;
	outputPath?: string;
	outputDir?: string;
	profileSlug?: string;
	maxLines: number;
	maxTokens: number;
	includeAttribution: boolean;
	headerTitle?: string;
	cursorGlobs?: string;
	cursorAlwaysApply?: boolean;
	cursorDescription?: string;
	existingContent?: string;
}

export interface CompiledRuleSection {
	sourcePath: string;
	title: string;
	priority: number;
	body: string;
	lineCount: number;
	tokenCount: number;
	truncated: boolean;
}

export interface CompileResult {
	target: RuleTargetKind;
	outputPath: string;
	content: string;
	lineCount: number;
	tokenCount: number;
	maxLines: number;
	maxTokens: number;
	overLineBudget: boolean;
	overTokenBudget: boolean;
	includedCount: number;
	truncatedCount: number;
	skippedCount: number;
	sections: CompiledRuleSection[];
}

export interface DiffLine {
	type: 'context' | 'add' | 'remove';
	text: string;
}

export interface DriftDiffResult {
	hasDrift: boolean;
	addedLines: number;
	removedLines: number;
	unchangedLines: number;
	lines: DiffLine[];
}

export const GENERATED_MARKER = '<!-- Compiled by Agent Rules Compiler -->';
export const TRUNCATION_MARKER = '<!-- Truncated by Agent Rules Compiler to stay within budget -->';

/** Normalizes a vault path by trimming, converting backslashes, removing traversal segments, and stripping slashes. */
export function normalizeVaultPath(raw: string): string {
	return raw
		.trim()
		.replace(/\\/g, '/')
		.replace(/^\/+/, '')
		.replace(/\/+$/, '')
		.split('/')
		.filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
		.join('/');
}

/** Returns true if any path segment starts with a dot (hidden folder/file such as `.cursor/rules/*.mdc`). */
export function hasHiddenPathSegment(rawPath: string): boolean {
	const norm = normalizeVaultPath(rawPath);
	if (!norm) return false;
	return norm.split('/').some((seg) => seg.startsWith('.'));
}

/** Normalizes a tag string by trimming whitespace and removing any leading # characters. */
export function normalizeTag(raw: string): string {
	return raw.trim().replace(/^#+/, '').trim();
}

/** Detects whether a file predominantly uses Windows CRLF (\r\n) or Unix LF (\n). */
export function detectLineEnding(text: string): '\r\n' | '\n' {
	return text.includes('\r\n') ? '\r\n' : '\n';
}

/** Converts all line endings in text to the requested EOL (\r\n or \n). */
export function applyLineEnding(text: string, eol: '\r\n' | '\n'): string {
	const normalized = text.replace(/\r\n/g, '\n');
	return eol === '\r\n' ? normalized.replace(/\n/g, '\r\n') : normalized;
}

/**
 * Deterministic token estimator calibrated for English/code Markdown.
 * Returns 0 for empty or whitespace-only text.
 */
export function estimateTokens(text: string): number {
	const trimmed = text.trim();
	if (!trimmed) return 0;
	const charEstimate = Math.ceil(trimmed.length / 4);
	const wordMatches = trimmed.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g);
	const tokenCount = wordMatches ? wordMatches.length : 0;
	return Math.max(1, Math.round((charEstimate + tokenCount) / 2));
}

/** Extracts a lightweight YAML frontmatter key/value map from Markdown when not pre-parsed. */
export function extractFrontmatter(markdown: string): Record<string, unknown> {
	const normalized = markdown.replace(/\r\n/g, '\n');
	if (!normalized.startsWith('---\n')) return {};
	if (normalized === '---\n---' || normalized.startsWith('---\n---\n')) return {};
	const endIdx = normalized.indexOf('\n---', 3);
	if (endIdx === -1) return {};
	const afterEnd = normalized.slice(endIdx + 4);
	if (afterEnd.length > 0 && !afterEnd.startsWith('\n')) return {};

	const yamlBlock = normalized.slice(4, endIdx);
	const result: Record<string, unknown> = {};
	const lines = yamlBlock.split('\n');
	let currentListKey: string | null = null;

	for (const rawLine of lines) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;

		if (currentListKey && /^\s*-\s+/.test(rawLine)) {
			const item = rawLine.replace(/^\s*-\s+/, '').trim().replace(/^['"]|['"]$/g, '');
			const existing = result[currentListKey];
			if (Array.isArray(existing)) {
				existing.push(item);
			}
			continue;
		}

		currentListKey = null;
		const colonIdx = rawLine.indexOf(':');
		if (colonIdx <= 0) continue;
		const key = rawLine.slice(0, colonIdx).trim();
		const rawVal = rawLine.slice(colonIdx + 1).trim();
		if (!key) continue;

		if (rawVal === '') {
			result[key] = [];
			currentListKey = key;
			continue;
		}
		if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
			const inner = rawVal.slice(1, -1).trim();
			result[key] = inner
				? inner
						.split(',')
						.map((part) => part.trim().replace(/^['"]|['"]$/g, ''))
						.filter(Boolean)
				: [];
			continue;
		}
		if (rawVal === 'true') {
			result[key] = true;
		} else if (rawVal === 'false') {
			result[key] = false;
		} else if (/^-?\d+(?:\.\d+)?$/.test(rawVal)) {
			result[key] = Number(rawVal);
		} else {
			result[key] = rawVal.replace(/^['"]|['"]$/g, '');
		}
	}

	return result;
}

/** Strips leading YAML frontmatter from Markdown while preserving body content. */
export function stripFrontmatter(markdown: string): string {
	const normalized = markdown.replace(/\r\n/g, '\n');
	if (!normalized.startsWith('---\n')) return normalized;
	if (normalized === '---\n---') return '';
	if (normalized.startsWith('---\n---\n')) return normalized.slice(8).replace(/^\n+/, '');
	const endIdx = normalized.indexOf('\n---', 3);
	if (endIdx === -1) return normalized;
	const afterEnd = normalized.slice(endIdx + 4);
	if (afterEnd.length > 0 && !afterEnd.startsWith('\n')) return normalized;
	return afterEnd.replace(/^\n+/, '');
}

/** Extracts inline #tags from Markdown body while skipping fenced code blocks, inline code, and URLs. */
export function extractInlineTags(markdown: string): string[] {
	const body = stripFrontmatter(markdown);
	const lines = body.split('\n');
	const tags = new Set<string>();
	let inFence: '`' | '~' | null = null;

	for (const line of lines) {
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const marker = fenceMatch[1]?.[0] as '`' | '~';
			if (!inFence) {
				inFence = marker;
			} else if (inFence === marker) {
				inFence = null;
			}
			continue;
		}
		if (inFence) continue;

		// Strip inline code spans and URLs before scanning for #tags.
		const cleaned = line
			.replace(/`[^`]*`/g, ' ')
			.replace(/https?:\/\/\S+/gi, ' ');

		const matches = cleaned.matchAll(/(?:^|[\s([{-])#([A-Za-z][A-Za-z0-9_/-]*)/g);
		for (const m of matches) {
			const tag = m[1];
			if (tag) tags.add(tag);
		}
	}

	return Array.from(tags);
}

/** Collects all normalized tags from note metadata, frontmatter, and inline body. */
export function getNoteTags(note: RuleSourceNote): string[] {
	const collected = new Set<string>();
	const addTag = (raw: string) => {
		const norm = normalizeTag(raw);
		if (norm) collected.add(norm);
	};

	if (Array.isArray(note.tags)) {
		for (const t of note.tags) addTag(t);
	}

	const fm = note.frontmatter ?? extractFrontmatter(note.content);
	const fmTags = fm.tags ?? fm.tag;
	if (typeof fmTags === 'string') {
		for (const part of fmTags.split(/[,\s]+/)) addTag(part);
	} else if (Array.isArray(fmTags)) {
		for (const item of fmTags) {
			if (typeof item === 'string') addTag(item);
		}
	}

	for (const inline of extractInlineTags(note.content)) {
		addTag(inline);
	}

	return Array.from(collected);
}

function tagMatchesPattern(noteTag: string, patternTag: string): boolean {
	const n = normalizeTag(noteTag).toLowerCase();
	const p = normalizeTag(patternTag).toLowerCase();
	if (!n || !p) return false;
	return n === p || n.startsWith(`${p}/`);
}

function isTruthyFrontmatterValue(val: unknown): boolean {
	if (val === true) return true;
	if (typeof val === 'number') return val !== 0;
	if (typeof val === 'string') {
		const lower = val.trim().toLowerCase();
		return lower === 'true' || lower === 'yes' || lower === '1';
	}
	return false;
}

/** Returns true when a note matches the configured Free discovery criteria (frontmatter, tag, or folder). */
export function matchesRuleSource(note: RuleSourceNote, config: RuleMatchConfig): boolean {
	const fm = note.frontmatter ?? extractFrontmatter(note.content);
	const fmKey = config.frontmatterKey.trim();
	if (fmKey && isTruthyFrontmatterValue(fm[fmKey])) {
		return true;
	}

	const targetTag = normalizeTag(config.tag);
	if (targetTag) {
		const noteTags = getNoteTags(note);
		if (noteTags.some((t) => tagMatchesPattern(t, targetTag))) {
			return true;
		}
	}

	const targetFolder = normalizeVaultPath(config.folder);
	if (targetFolder) {
		const notePath = normalizeVaultPath(note.path);
		if (notePath.toLowerCase().startsWith(`${targetFolder.toLowerCase()}/`)) {
			return true;
		}
	}

	return false;
}

function scalarToString(val: unknown): string {
	if (typeof val === 'string') return val.trim();
	if (typeof val === 'number' || typeof val === 'boolean') return String(val);
	return '';
}

/** Returns true when a note matches a Pro project profile (all non-empty criteria in the profile must match). */
export function matchesProfile(note: RuleSourceNote, profile: RuleProfile): boolean {
	const tag = normalizeTag(profile.tag);
	const folder = normalizeVaultPath(profile.folder);
	const propKey = profile.propertyKey.trim();
	const propVal = profile.propertyValue.trim();

	if (!tag && !folder && !propKey) {
		return matchesRuleSource(note, {
			frontmatterKey: 'agent_rule',
			tag: 'agent-rule',
			folder: '',
		});
	}

	if (tag) {
		const noteTags = getNoteTags(note);
		if (!noteTags.some((t) => tagMatchesPattern(t, tag))) {
			return false;
		}
	}

	if (folder) {
		const notePath = normalizeVaultPath(note.path);
		if (!notePath.toLowerCase().startsWith(`${folder.toLowerCase()}/`)) {
			return false;
		}
	}

	if (propKey) {
		const fm = note.frontmatter ?? extractFrontmatter(note.content);
		const actual = fm[propKey];
		if (propVal) {
			if (Array.isArray(actual)) {
				const found = actual.some((item) => scalarToString(item).toLowerCase() === propVal.toLowerCase());
				if (!found) return false;
			} else if (actual === undefined || actual === null) {
				return false;
			} else if (scalarToString(actual).toLowerCase() !== propVal.toLowerCase()) {
				return false;
			}
		} else if (!isTruthyFrontmatterValue(actual) && !(typeof actual === 'string' && actual.trim().length > 0)) {
			return false;
		}
	}

	return true;
}

/** Reads numeric rule priority from frontmatter (`rule_priority` or `priority`), defaulting to 0. */
export function getNotePriority(note: RuleSourceNote): number {
	const fm = note.frontmatter ?? extractFrontmatter(note.content);
	const raw = fm.rule_priority ?? fm.priority;
	if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
	if (typeof raw === 'string' && raw.trim() !== '') {
		const parsed = Number(raw.trim());
		if (Number.isFinite(parsed)) return parsed;
	}
	return 0;
}

/** Deterministically sorts rule notes by priority descending, then title, then path. */
export function sortRuleNotes(notes: readonly RuleSourceNote[]): RuleSourceNote[] {
	return [...notes].sort((a, b) => {
		const pDiff = getNotePriority(b) - getNotePriority(a);
		if (pDiff !== 0) return pDiff;
		const tDiff = a.title.toLowerCase().localeCompare(b.title.toLowerCase());
		if (tDiff !== 0) return tDiff;
		return a.path.localeCompare(b.path);
	});
}

/** Normalizes a note body: strips frontmatter, trims excess blank lines, and demotes H1/H2 outside code fences. */
export function normalizeRuleBody(markdown: string): string {
	const body = stripFrontmatter(markdown).trim();
	if (!body) return '';

	const lines = body.split('\n');
	const out: string[] = [];
	let inFence: '`' | '~' | null = null;
	let prevBlank = false;

	for (const line of lines) {
		const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
		if (fenceMatch) {
			const marker = fenceMatch[1]?.[0] as '`' | '~';
			if (!inFence) {
				inFence = marker;
			} else if (inFence === marker) {
				inFence = null;
			}
			out.push(line);
			prevBlank = false;
			continue;
		}

		if (inFence) {
			out.push(line);
			prevBlank = false;
			continue;
		}

		const isBlank = line.trim().length === 0;
		if (isBlank) {
			if (!prevBlank) out.push('');
			prevBlank = true;
			continue;
		}
		prevBlank = false;

		// Demote H1 (# ) and H2 (## ) inside rule bodies to H3 (### ) so compiled sections keep clean hierarchy.
		const headingMatch = line.match(/^(#{1,2})\s+(.+)$/);
		if (headingMatch) {
			out.push(`### ${headingMatch[2]}`);
		} else {
			out.push(line);
		}
	}

	return out.join('\n').trim();
}

function escapeYamlDoubleQuoted(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim();
}

/** Formats valid YAML frontmatter for Cursor `.cursor/rules/*.mdc` rule files. */
export function formatCursorMdcFrontmatter(opts: {
	description: string;
	globs: string;
	alwaysApply: boolean;
}): string {
	const desc = escapeYamlDoubleQuoted(opts.description || 'Compiled Obsidian agent rules');
	const globs = opts.globs.trim();
	const lines = [
		'---',
		`description: "${desc}"`,
	];
	if (globs) {
		lines.push(`globs: "${escapeYamlDoubleQuoted(globs)}"`);
	}
	lines.push(`alwaysApply: ${opts.alwaysApply ? 'true' : 'false'}`);
	lines.push('---');
	return lines.join('\n');
}

/** Slugifies a profile name into a safe filename stem for `.cursor/rules/<slug>.mdc`. */
export function slugifyProfileName(name: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	return slug || 'obsidian-rules';
}

/** Returns the default vault output path for a given target kind and optional output directory. */
export function defaultOutputPathForTarget(
	target: RuleTargetKind,
	outputDir = '',
	profileSlug = 'obsidian-rules',
): string {
	const dir = normalizeVaultPath(outputDir);
	const prefix = dir ? `${dir}/` : '';
	switch (target) {
		case 'claude':
			return `${prefix}CLAUDE.md`;
		case 'agents':
			return `${prefix}AGENTS.md`;
		case 'gemini':
			return `${prefix}GEMINI.md`;
		case 'cursor-mdc':
			return `${prefix}.cursor/rules/${slugifyProfileName(profileSlug)}.mdc`;
	}
}

function defaultHeaderTitle(target: RuleTargetKind): string {
	switch (target) {
		case 'claude':
			return 'CLAUDE.md';
		case 'agents':
			return 'AGENTS.md';
		case 'gemini':
			return 'GEMINI.md';
		case 'cursor-mdc':
			return 'Cursor Agent Rules';
	}
}

function formatSourceLink(path: string, title: string): string {
	const withoutExt = normalizeVaultPath(path).replace(/\.md$/i, '');
	if (withoutExt.toLowerCase() === title.toLowerCase()) {
		return `[[${withoutExt}]]`;
	}
	return `[[${withoutExt}|${title}]]`;
}

/**
 * Compiles matched notes into a deterministic, token- and line-budgeted rule file.
 * Preserves CRLF if existingContent uses CRLF.
 */
export function compileRules(notes: readonly RuleSourceNote[], options: CompileOptions): CompileResult {
	const maxLines = Math.max(10, Math.round(options.maxLines));
	const maxTokens = Math.max(50, Math.round(options.maxTokens));
	const outputPath =
		options.outputPath && options.outputPath.trim()
			? normalizeVaultPath(options.outputPath)
			: defaultOutputPathForTarget(options.target, options.outputDir, options.profileSlug);

	const sorted = sortRuleNotes(notes);
	const headerParts: string[] = [];

	if (options.target === 'cursor-mdc') {
		headerParts.push(
			formatCursorMdcFrontmatter({
				description: options.cursorDescription ?? options.headerTitle ?? 'Compiled Obsidian agent rules',
				globs: options.cursorGlobs ?? '',
				alwaysApply: options.cursorAlwaysApply ?? true,
			}),
		);
		headerParts.push('');
	}

	const title = options.headerTitle?.trim() || defaultHeaderTitle(options.target);
	headerParts.push(`# ${title}`);
	headerParts.push(GENERATED_MARKER);

	const outputLines: string[] = headerParts.join('\n').split('\n');
	const headerLineCount = outputLines.length;
	const sections: CompiledRuleSection[] = [];
	let truncatedCount = 0;
	let skippedCount = 0;
	let budgetExhausted = false;

	const currentTokenCount = (lines: readonly string[]): number => estimateTokens(lines.join('\n'));

	for (const note of sorted) {
		const body = normalizeRuleBody(note.content);
		if (!body) continue;

		if (budgetExhausted) {
			skippedCount += 1;
			continue;
		}

		const sectionHeaderLines: string[] = ['', `## ${note.title}`];
		if (options.includeAttribution) {
			sectionHeaderLines.push(`> Source: ${formatSourceLink(note.path, note.title)}`);
		}
		sectionHeaderLines.push('');

		const bodyLines = body.split('\n');
		const fullSectionLines = [...sectionHeaderLines, ...bodyLines];
		const candidateLines = [...outputLines, ...fullSectionLines];
		const candidateTokens = currentTokenCount(candidateLines);

		if (candidateLines.length <= maxLines && candidateTokens <= maxTokens) {
			outputLines.push(...fullSectionLines);
			sections.push({
				sourcePath: note.path,
				title: note.title,
				priority: getNotePriority(note),
				body,
				lineCount: fullSectionLines.length,
				tokenCount: estimateTokens(fullSectionLines.join('\n')),
				truncated: false,
			});
			continue;
		}

		// Try to include a cleanly truncated prefix of this section, reserving room for TRUNCATION_MARKER.
		const reserveLines = 2; // blank line + TRUNCATION_MARKER
		const availableLines = maxLines - outputLines.length - sectionHeaderLines.length - reserveLines;
		if (availableLines < 1) {
			skippedCount += 1;
			budgetExhausted = true;
			continue;
		}

		const keptBodyLines: string[] = [];
		for (let i = 0; i < Math.min(bodyLines.length, availableLines); i++) {
			const nextLine = bodyLines[i] ?? '';
			const probe = [...outputLines, ...sectionHeaderLines, ...keptBodyLines, nextLine, '', TRUNCATION_MARKER];
			if (probe.length > maxLines || currentTokenCount(probe) > maxTokens) {
				break;
			}
			keptBodyLines.push(nextLine);
		}

		if (keptBodyLines.length === 0) {
			skippedCount += 1;
			budgetExhausted = true;
			continue;
		}

		const partialLines = [...sectionHeaderLines, ...keptBodyLines];
		outputLines.push(...partialLines);
		sections.push({
			sourcePath: note.path,
			title: note.title,
			priority: getNotePriority(note),
			body: keptBodyLines.join('\n'),
			lineCount: partialLines.length,
			tokenCount: estimateTokens(partialLines.join('\n')),
			truncated: true,
		});
		truncatedCount += 1;
		budgetExhausted = true;
	}

	if (truncatedCount > 0 || skippedCount > 0) {
		const findOpenFence = (lines: readonly string[]): string | null => {
			let fence: string | null = null;
			for (const line of lines) {
				const m = line.match(/^\s*(`{3,}|~{3,})/);
				if (m && m[1]) {
					if (!fence) fence = m[1];
					else if (fence[0] === m[1][0]) fence = null;
				}
			}
			return fence;
		};
		// Close any open fenced code block left by truncation before appending the marker,
		// recomputing fence state if popping lines removes the opening fence itself.
		let openFence = findOpenFence(outputLines);
		let closingLines = openFence ? [openFence, '', TRUNCATION_MARKER] : ['', TRUNCATION_MARKER];
		while (outputLines.length + closingLines.length > maxLines && outputLines.length > headerLineCount) {
			outputLines.pop();
			openFence = findOpenFence(outputLines);
			closingLines = openFence ? [openFence, '', TRUNCATION_MARKER] : ['', TRUNCATION_MARKER];
		}
		outputLines.push(...closingLines);
	}

	const lfContent = `${outputLines.join('\n').trimEnd()}\n`;
	const eol = options.existingContent ? detectLineEnding(options.existingContent) : '\n';
	const finalContent = applyLineEnding(lfContent, eol);
	const finalLines = lfContent.split('\n');
	// Trailing newline creates an empty final split element; count actual content lines.
	const lineCount = finalLines[finalLines.length - 1] === '' ? finalLines.length - 1 : finalLines.length;
	const tokenCount = estimateTokens(lfContent);

	return {
		target: options.target,
		outputPath,
		content: finalContent,
		lineCount,
		tokenCount,
		maxLines,
		maxTokens,
		overLineBudget: lineCount > maxLines,
		overTokenBudget: tokenCount > maxTokens,
		includedCount: sections.length,
		truncatedCount,
		skippedCount,
		sections,
	};
}

/** Compiles one target (Free) or multiple simultaneous targets (Pro). */
export function compileMultiTarget(
	notes: readonly RuleSourceNote[],
	targets: readonly RuleTargetKind[],
	baseOptions: Omit<CompileOptions, 'target' | 'outputPath'>,
	proEnabled: boolean,
	existingByPath: Readonly<Record<string, string>> = {},
	outputPathOverrides: Partial<Record<RuleTargetKind, string>> = {},
): CompileResult[] {
	const uniqueTargets: RuleTargetKind[] = [];
	for (const t of targets) {
		if (!uniqueTargets.includes(t)) uniqueTargets.push(t);
	}
	const effectiveTargets: RuleTargetKind[] = proEnabled
		? uniqueTargets.length > 0
			? uniqueTargets
			: ['claude']
		: [uniqueTargets[0] === 'agents' ? 'agents' : 'claude'];

	return effectiveTargets.map((target) => {
		const override = outputPathOverrides[target]?.trim();
		const outputPath = override
			? normalizeVaultPath(override)
			: defaultOutputPathForTarget(target, baseOptions.outputDir, baseOptions.profileSlug);
		return compileRules(notes, {
			...baseOptions,
			target,
			outputPath,
			existingContent: existingByPath[outputPath],
		});
	});
}

/**
 * Computes a deterministic line-level drift diff between existingContent and compiledContent.
 * Normalizes CRLF to LF before diffing so line-ending preservation never creates noisy diffs.
 */
export function computeDriftDiff(existingContent: string, compiledContent: string): DriftDiffResult {
	const oldText = existingContent.replace(/\r\n/g, '\n');
	const newText = compiledContent.replace(/\r\n/g, '\n');

	if (oldText === newText) {
		const lines = oldText ? oldText.split('\n') : [];
		if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
		return {
			hasDrift: false,
			addedLines: 0,
			removedLines: 0,
			unchangedLines: lines.length,
			lines: lines.map((text) => ({ type: 'context' as const, text })),
		};
	}

	const a = oldText ? oldText.split('\n') : [];
	if (a.length > 0 && a[a.length - 1] === '') a.pop();
	const b = newText ? newText.split('\n') : [];
	if (b.length > 0 && b[b.length - 1] === '') b.pop();

	// Trim shared prefix and suffix before LCS so large files with localized edits stay fast and accurate.
	let prefixLen = 0;
	const minLen = Math.min(a.length, b.length);
	while (prefixLen < minLen && a[prefixLen] === b[prefixLen]) {
		prefixLen += 1;
	}

	let suffixLen = 0;
	while (
		suffixLen < minLen - prefixLen &&
		a[a.length - 1 - suffixLen] === b[b.length - 1 - suffixLen]
	) {
		suffixLen += 1;
	}

	const prefixLines: DiffLine[] = a.slice(0, prefixLen).map((text) => ({ type: 'context', text }));
	const suffixLines: DiffLine[] = suffixLen > 0
		? a.slice(a.length - suffixLen).map((text) => ({ type: 'context', text }))
		: [];

	const midA = a.slice(prefixLen, a.length - suffixLen);
	const midB = b.slice(prefixLen, b.length - suffixLen);
	const m = midA.length;
	const n = midB.length;

	// Guard against huge O(m*n) memory on pathological inputs while preserving shared prefix/suffix context.
	if (m * n > 250_000) {
		const diffLines: DiffLine[] = [
			...prefixLines,
			...midA.map((text) => ({ type: 'remove' as const, text })),
			...midB.map((text) => ({ type: 'add' as const, text })),
			...suffixLines,
		];
		return {
			hasDrift: m > 0 || n > 0,
			addedLines: n,
			removedLines: m,
			unchangedLines: prefixLen + suffixLen,
			lines: diffLines,
		};
	}

	const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
	for (let i = m - 1; i >= 0; i--) {
		for (let j = n - 1; j >= 0; j--) {
			if (midA[i] === midB[j]) {
				dp[i]![j] = (dp[i + 1]?.[j + 1] ?? 0) + 1;
			} else {
				dp[i]![j] = Math.max(dp[i + 1]?.[j] ?? 0, dp[i]?.[j + 1] ?? 0);
			}
		}
	}

	const lines: DiffLine[] = [...prefixLines];
	let i = 0;
	let j = 0;
	let addedLines = 0;
	let removedLines = 0;
	let unchangedLines = prefixLen + suffixLen;

	while (i < m && j < n) {
		if (midA[i] === midB[j]) {
			lines.push({ type: 'context', text: midA[i] ?? '' });
			unchangedLines += 1;
			i += 1;
			j += 1;
		} else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
			lines.push({ type: 'remove', text: midA[i] ?? '' });
			removedLines += 1;
			i += 1;
		} else {
			lines.push({ type: 'add', text: midB[j] ?? '' });
			addedLines += 1;
			j += 1;
		}
	}
	while (i < m) {
		lines.push({ type: 'remove', text: midA[i] ?? '' });
		removedLines += 1;
		i += 1;
	}
	while (j < n) {
		lines.push({ type: 'add', text: midB[j] ?? '' });
		addedLines += 1;
		j += 1;
	}
	lines.push(...suffixLines);

	return {
		hasDrift: addedLines > 0 || removedLines > 0,
		addedLines,
		removedLines,
		unchangedLines,
		lines,
	};
}

/** Returns true if filePath matches any managed compiler output path (prevents auto-recompile loops). */
export function isManagedOutputPath(filePath: string, outputPaths: readonly string[]): boolean {
	const norm = normalizeVaultPath(filePath).toLowerCase();
	if (!norm) return false;
	return outputPaths.some((p) => normalizeVaultPath(p).toLowerCase() === norm);
}

/** Golden-vector entry point for packages/spec/vectors/agent-rules-compiler.json. */
export function compileRulesVector(input: {
	notes: RuleSourceNote[];
	match?: RuleMatchConfig;
	options: CompileOptions;
}): {
	outputPath: string;
	content: string;
	includedCount: number;
	truncatedCount: number;
	skippedCount: number;
} {
	const matched = input.match
		? input.notes.filter((note) => matchesRuleSource(note, input.match!))
		: input.notes;
	const result = compileRules(matched, input.options);
	return {
		outputPath: result.outputPath,
		content: result.content,
		includedCount: result.includedCount,
		truncatedCount: result.truncatedCount,
		skippedCount: result.skippedCount,
	};
}
