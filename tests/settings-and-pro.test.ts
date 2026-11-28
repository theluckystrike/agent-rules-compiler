import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, resolveActiveTargets } from '../src/settings';
import { PLUGIN_ID, PRO_UI, proGoUrl } from '../src/pro';
import { PRO_FEATURES } from '../src/pro-features';

describe('settings normalization and Pro wiring', () => {
	it('normalizes missing, out-of-range, and hand-edited settings safely', () => {
		const norm = normalizeSettings({
			primaryTarget: 'agents',
			outputPath: '',
			sourceTag: '##agent-rule',
			sourceFolder: '/ADRs/',
			maxLines: 2,
			maxTokens: 999999,
			profiles: [
				{
					id: '',
					name: 'Web App',
					tag: '#web',
					folder: '/Docs/Web/',
					propertyKey: 'area',
					propertyValue: 'web',
					outputDir: '/Out/',
					targets: ['claude', 'cursor-mdc'],
					maxLines: 5,
					maxTokens: 10,
					cursorGlobs: 'src/**/*.tsx',
					cursorAlwaysApply: false,
				},
			],
		});

		expect(norm.primaryTarget).toBe('agents');
		expect(norm.outputPath).toBe('AGENTS.md');
		expect(norm.sourceTag).toBe('agent-rule');
		expect(norm.sourceFolder).toBe('ADRs');
		expect(norm.maxLines).toBe(10);
		expect(norm.maxTokens).toBe(32000);
		expect(norm.profiles).toHaveLength(1);
		expect(norm.profiles[0]!.tag).toBe('web');
		expect(norm.profiles[0]!.folder).toBe('Docs/Web');
		expect(norm.profiles[0]!.outputDir).toBe('Out');
		expect(norm.profiles[0]!.maxLines).toBe(10);
		expect(norm.profiles[0]!.maxTokens).toBe(50);
	});

	it('resolves active targets symmetrically according to Free vs Pro tier', () => {
		const defaults = normalizeSettings(DEFAULT_SETTINGS);
		expect(resolveActiveTargets(defaults, false)).toEqual(['claude']);
		expect(resolveActiveTargets(defaults, true)).toEqual(['claude', 'agents', 'cursor-mdc', 'gemini']);

		const agentsOnly = normalizeSettings({
			...DEFAULT_SETTINGS,
			primaryTarget: 'agents',
			enableClaudeTarget: false,
			enableAgentsTarget: true,
			enableCursorMdcTarget: false,
			enableGeminiTarget: false,
		});
		expect(resolveActiveTargets(agentsOnly, true)).toEqual(['agents']);
	});

	it('uses clean /pro/go attribution URLs with zero hardcoded GitHub Sponsors links', () => {
		expect(proGoUrl('settings')).toBe(`https://notemods.com/pro/go?p=${PLUGIN_ID}&s=settings`);
		expect(proGoUrl('compiler-modal')).toBe(`https://notemods.com/pro/go?p=${PLUGIN_ID}&s=compiler-modal`);
		expect(PRO_UI.proSummary.length).toBeGreaterThan(20);
		expect(PRO_FEATURES).toHaveLength(4);
	});
});
