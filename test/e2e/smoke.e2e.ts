import { browser, expect } from '@wdio/globals';
import { pluginId, reloadPlugin } from './load';

describe('Agent Rules Compiler end-to-end', () => {
	it('loads and reloads without errors', async () => {
		const state = await reloadPlugin(pluginId);
		expect(state.enabled).toBe(true);
		expect(state.reloaded).toBe(true);
		expect(state.errors).toEqual([]);
	});

	it('opens the Settings tab without errors and renders ProValueCard /pro/go link', async () => {
		await browser.executeObsidian(({ app }) => {
			const setting = (app as unknown as {
				setting: { open: () => void; openTabById: (id: string) => void };
			}).setting;
			setting.open();
			setting.openTabById('agent-rules-compiler');
		});

		await browser.waitUntil(
			async () =>
				await browser.executeObsidian(({ app }) => {
					const setting = (app as unknown as {
						setting: { activeTab?: { containerEl?: HTMLElement } };
					}).setting;
					const el =
						setting.activeTab?.containerEl ??
						document.querySelector<HTMLElement>('.modal.mod-settings .vertical-tab-content');
					return Boolean(el?.textContent?.includes('Rule discovery and budget'));
				}),
			{ timeout: 5000, timeoutMsg: 'Settings tab content did not render' },
		);

		const result = await browser.executeObsidian(({ app }) => {
			const setting = (app as unknown as {
				setting: { activeTab?: { containerEl?: HTMLElement }; close: () => void };
			}).setting;
			const el =
				setting.activeTab?.containerEl ??
				document.querySelector<HTMLElement>('.modal.mod-settings .vertical-tab-content');
			const text = el?.textContent ?? '';
			const cta = el?.querySelector<HTMLAnchorElement>('a.pf-pro-value-card-cta');
			const href = cta?.getAttribute('href') ?? '';
			setting.close();
			return { text, href };
		});

		expect(result.text).toContain('Rule discovery and budget');
		expect(result.text).toContain('Primary rule target');
		expect(result.text).toContain('Project profiles (Pro)');
		expect(result.href).toBe('https://notemods.com/pro/go?p=agent-rules-compiler&s=settings');
	});

	it('compiles tagged and frontmatter-marked ADR notes into CLAUDE.md atomically via the modal', async () => {
		await browser.executeObsidian(async ({ app }) => {
			if (!app.vault.getAbstractFileByPath('ADRs')) {
				await app.vault.createFolder('ADRs');
			}
			const adr1 =
				'---\nagent_rule: true\nrule_priority: 10\n---\n- Keep pure TypeScript core separate from Obsidian UI.\n- Preserve CRLF line endings on existing files.\n';
			const adr2 = '# Testing Rules\n#agent-rule\n- Run Vitest on all core functions before release.\n';
			const f1 = app.vault.getAbstractFileByPath('ADRs/001-architecture.md');
			if (f1) await app.vault.modify(f1 as never, adr1);
			else await app.vault.create('ADRs/001-architecture.md', adr1);

			const f2 = app.vault.getAbstractFileByPath('ADRs/002-testing.md');
			if (f2) await app.vault.modify(f2 as never, adr2);
			else await app.vault.create('ADRs/002-testing.md', adr2);

			(app as unknown as { commands: { executeCommandById: (id: string) => void } }).commands.executeCommandById(
				'agent-rules-compiler:open-rules-compiler',
			);
		});

		await browser.waitUntil(
			async () =>
				await browser.execute(() => {
					const pre = document.querySelector('.arc-modal .arc-preview-pre');
					return Boolean(pre?.textContent?.includes('001-architecture'));
				}),
			{ timeout: 6000, timeoutMsg: 'Compiler modal preview did not render compiled rules' },
		);

		const modalCheck = await browser.execute(() => {
			const statsText = document.querySelector('.arc-modal .arc-stats-row')?.textContent ?? '';
			const upgradeHref =
				document.querySelector<HTMLAnchorElement>('.arc-modal a.pf-pro-value-card-cta')?.getAttribute('href') ?? '';
			const writeBtn = document.querySelector<HTMLButtonElement>('.arc-modal .arc-write-btn');
			writeBtn?.click();
			return { statsText, upgradeHref, clicked: Boolean(writeBtn) };
		});

		expect(modalCheck.clicked).toBe(true);
		expect(modalCheck.statsText).toContain('Lines:');
		expect(modalCheck.statsText).toContain('Tokens:');
		expect(modalCheck.upgradeHref).toBe('https://notemods.com/pro/go?p=agent-rules-compiler&s=compiler-modal');

		await browser.waitUntil(
			async () => {
				const content = await browser.executeObsidian(async ({ app }) => {
					const file = app.vault.getAbstractFileByPath('CLAUDE.md');
					return file ? await app.vault.read(file as never) : '';
				});
				return (
					content.includes('# CLAUDE.md') &&
					content.includes('Keep pure TypeScript core separate from Obsidian UI.') &&
					content.includes('Run Vitest on all core functions before release.')
				);
			},
			{ timeout: 6000, timeoutMsg: 'CLAUDE.md was not written to the vault' },
		);
	});

	it('opens What Pro adds modal and runs an interactive demo without errors', async () => {
		await browser.executeObsidian(({ app }) => {
			(app as unknown as { commands: { executeCommandById: (id: string) => void } }).commands.executeCommandById(
				'agent-rules-compiler:what-pro-adds',
			);
		});

		await browser.waitUntil(
			async () => (await browser.execute(() => Boolean(document.querySelector('.modal-title')))),
			{ timeout: 5000, timeoutMsg: 'What Pro adds modal did not open' },
		);

		const result = await browser.execute(() => {
			const title = document.querySelector('.modal-title')?.textContent ?? '';
			const tryBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.modal button')).find(
				(b) => b.textContent?.trim() === 'Try it',
			);
			tryBtn?.click();
			const bodyText = document.querySelector('.modal-content')?.textContent ?? '';
			const closeBtn = document.querySelector<HTMLElement>('.modal-close-button');
			closeBtn?.click();
			return { title, clicked: Boolean(tryBtn), bodyText };
		});

		expect(result.title).toContain('What Pro adds');
		expect(result.clicked).toBe(true);
		expect(result.bodyText).toContain('.cursor/rules/obsidian-rules.mdc');
	});
});
