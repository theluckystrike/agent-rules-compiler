// Interactive What Pro adds modal configuration with in-memory sample demos.
// Demos run pure compiler-core functions on sample strings and never read or modify vault files.
import type { App } from 'obsidian';
import type { SponsorsManager } from './license/index';
import { demoText, showWhatProAdds, type WhatProDemoFeature, type WhatProModal } from './license/github-obsidian';
import {
	compileMultiTarget,
	compileRules,
	computeDriftDiff,
	isManagedOutputPath,
	matchesProfile,
	type RuleProfile,
	type RuleSourceNote,
} from './compiler-core';
import { PRO_FEATURES } from './pro-features';
import { PRO_UI, SPONSORS } from './pro';

const SAMPLE_NOTES: RuleSourceNote[] = [
	{
		path: 'ADRs/001-typescript-strict.md',
		title: 'TypeScript Strict Mode',
		content:
			'---\nagent_rule: true\nrule_priority: 10\nproject: backend\n---\n- Keep `strict: true` enabled.\n- Never use `any` in public module signatures.',
		tags: ['agent-rule', 'backend'],
	},
	{
		path: 'ADRs/002-atomic-writes.md',
		title: 'Atomic Vault Writes',
		content:
			'---\nagent_rule: true\nrule_priority: 5\nproject: frontend\n---\n- Use `vault.process` instead of read+modify.\n- Preserve CRLF line endings.',
		tags: ['agent-rule', 'frontend'],
	},
];

const SAMPLE_PROFILE: RuleProfile = {
	id: 'prof-backend',
	name: 'Backend API',
	tag: 'backend',
	folder: 'ADRs',
	propertyKey: 'project',
	propertyValue: 'backend',
	outputDir: 'Repos/Backend',
	targets: ['claude', 'cursor-mdc'],
	maxLines: 120,
	maxTokens: 1500,
	cursorGlobs: 'src/api/**/*.ts',
	cursorAlwaysApply: false,
};

const DEMOS: Record<string, (el: HTMLElement) => void> = {
	'multi-target': (el) => {
		const outputs = compileMultiTarget(
			SAMPLE_NOTES,
			['claude', 'agents', 'cursor-mdc', 'gemini'],
			{
				maxLines: 200,
				maxTokens: 2000,
				includeAttribution: true,
				cursorGlobs: '**/*.ts, **/*.tsx',
				cursorAlwaysApply: true,
			},
			true,
		);
		const summary = outputs
			.map((o) => `${o.outputPath} (${o.lineCount} lines, ~${o.tokenCount} tokens)`)
			.join('\n');
		const mdcPreview = outputs.find((o) => o.target === 'cursor-mdc')?.content.split('\n').slice(0, 8).join('\n') ?? '';
		demoText(
			el,
			'Compiling 2 ADR notes into all 4 agent rule targets simultaneously:',
			`${summary}\n\n.cursor/rules/obsidian-rules.mdc header:\n${mdcPreview}`,
		);
	},
	'project-profiles': (el) => {
		const matched = SAMPLE_NOTES.filter((n) => matchesProfile(n, SAMPLE_PROFILE));
		const compiled = compileRules(matched, {
			target: 'cursor-mdc',
			outputDir: SAMPLE_PROFILE.outputDir,
			profileSlug: SAMPLE_PROFILE.name,
			maxLines: SAMPLE_PROFILE.maxLines,
			maxTokens: SAMPLE_PROFILE.maxTokens,
			includeAttribution: true,
			cursorGlobs: SAMPLE_PROFILE.cursorGlobs,
			cursorAlwaysApply: SAMPLE_PROFILE.cursorAlwaysApply,
		});
		demoText(
			el,
			`Profile "${SAMPLE_PROFILE.name}" (#${SAMPLE_PROFILE.tag} + ${SAMPLE_PROFILE.folder}/ + ${SAMPLE_PROFILE.propertyKey}=${SAMPLE_PROFILE.propertyValue}):`,
			`Matched ${matched.length} of ${SAMPLE_NOTES.length} notes -> ${compiled.outputPath}\n\n${compiled.content.trim()}`,
		);
	},
	'drift-diff': (el) => {
		const existing = '# CLAUDE.md\n<!-- Compiled by Agent Rules Compiler -->\n\n## TypeScript Strict Mode\n- Keep `strict: true` enabled.\n';
		const fresh = compileRules([SAMPLE_NOTES[0]!], {
			target: 'claude',
			maxLines: 200,
			maxTokens: 2000,
			includeAttribution: true,
		});
		const diff = computeDriftDiff(existing, fresh.content);
		const rendered = diff.lines
			.map((l) => `${l.type === 'add' ? '+' : l.type === 'remove' ? '-' : ' '} ${l.text}`)
			.join('\n');
		demoText(
			el,
			`Drift detected (+${diff.addedLines} / -${diff.removedLines} lines) before overwriting CLAUDE.md:`,
			rendered,
		);
	},
	'auto-recompile': (el) => {
		const managed = ['CLAUDE.md', 'AGENTS.md', '.cursor/rules/obsidian-rules.mdc', 'GEMINI.md'];
		const adrSelf = isManagedOutputPath('ADRs/001-typescript-strict.md', managed);
		const claudeSelf = isManagedOutputPath('CLAUDE.md', managed);
		demoText(
			el,
			'Auto-recompile watches source notes and guards against self-write loops:',
			`Edit ADRs/001-typescript-strict.md -> managed output: ${String(adrSelf)} -> triggers atomic vault.process recompile\nWrite CLAUDE.md -> managed output: ${String(claudeSelf)} -> skipped (zero loop)`,
		);
	},
};

export function whatProFeatures(): WhatProDemoFeature[] {
	return PRO_FEATURES.map((f) => ({
		...f,
		demo:
			DEMOS[f.id] ??
			((el: HTMLElement) => {
				el.createEl('p', { text: f.line });
			}),
	}));
}

export function openWhatPro(app: App, pro: SponsorsManager | null, pluginId: string, pluginName: string): WhatProModal {
	return showWhatProAdds(app, pro, { pluginId, pluginName, features: whatProFeatures(), priceText: PRO_UI.priceText }, SPONSORS);
}
