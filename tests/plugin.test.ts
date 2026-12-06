import { describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import AgentRulesCompilerPlugin from '../src/main';
import { RulesCompilerModal, readExistingVaultFile } from '../src/modal';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import manifest from '../manifest.json';

describe('AgentRulesCompilerPlugin', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new AgentRulesCompilerPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
	});

	it('repairs bad saved settings', () => {
		expect(normalizeSettings({ prefix: 5 as never })).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
	});

	it('skips unreadable notes in collectSourceNotes and guards readExistingVaultFile', async () => {
		const app = App.createConfigured__({
			files: {
				'notes/ok.md': '# Good\n#agent-rule\nAlways run tests.',
				'notes/bad.md': '# Bad\n#agent-rule\nBroken.',
				'CLAUDE.md': '# Existing',
			},
		});
		const plugin = new AgentRulesCompilerPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		const origCachedRead = app.vault.cachedRead.bind(app.vault);
		vi.spyOn(app.vault, 'cachedRead').mockImplementation(async (f) => {
			if (f.path === 'notes/bad.md') throw new Error('EIO');
			return origCachedRead(f);
		});
		const notes = await plugin.collectSourceNotes(null);
		expect(notes.map((n) => n.path)).toEqual(['notes/ok.md']);

		vi.spyOn(app.vault, 'read').mockRejectedValueOnce(new Error('EACCES'));
		expect(await readExistingVaultFile(app as never, 'CLAUDE.md')).toBe('');
		vi.restoreAllMocks();
	});

	it('renders ARIA live status region, tablist semantics, and pressed target pills in RulesCompilerModal', async () => {
		const app = App.createConfigured__({ files: { 'notes/ok.md': '# Rule\n#agent-rule\nUse TypeScript.' } });
		const plugin = new AgentRulesCompilerPlugin(app as never, manifest as never);
		await plugin.loadSettings();
		const modal = new RulesCompilerModal(app as never, plugin);
		modal.onOpen();
		await new Promise((r) => setTimeout(r, 20));
		const status = modal.contentEl.querySelector('[role="status"]');
		expect(status?.getAttribute('aria-live')).toBe('polite');
		const tablist = modal.contentEl.querySelector('[role="tablist"]');
		expect(tablist).not.toBeNull();
		const tabs = modal.contentEl.querySelectorAll('[role="tab"]');
		expect(tabs.length).toBe(2);
		expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
		const activePill = modal.contentEl.querySelector('.arc-pill[aria-pressed="true"]');
		expect(activePill?.getAttribute('data-target')).toBe('claude');
		modal.onClose();
	});
});
