import test from 'node:test';
import assert from 'node:assert/strict';
import { configureUiHost, handleExportFormatChange, openModal, resetExportConfigsCache } from './ui.js';

test('export opens with SocialCalc and allows switching to SGML and Excel', async () => {
    const element = () => ({
        classList: { add() {}, remove() {} },
        style: {},
        value: '',
        select() {},
    });
    const elements = Object.fromEntries([
        'data-modal', 'modal-title', 'modal-desc', 'modal-textarea', 'data-modal-action-btn',
        'modal-format-row', 'export-format-select', 'modal-config-row', 'export-config-select',
    ].map((id) => [id, element()]));
    const configSelect = elements['export-config-select'];
    configSelect.appendChild = (option) => { configSelect.value = option.value; };
    const previousDocument = globalThis.document;
    globalThis.document = {
        getElementById: (id) => elements[id],
        createElement: () => element(),
    };

    let configRequests = 0;
    let sgmlRequests = 0;
    configureUiHost({
        isDataTransferAllowed: () => true,
        exportSocialCalc: () => 'socialcalc data',
        getOnFetchConfigs: () => async () => {
            configRequests += 1;
            return { configs: ['schema'] };
        },
        getOnFetchSgml: () => async (config) => {
            sgmlRequests += 1;
            assert.equal(config, 'schema');
            return 'sgml data';
        },
    });
    resetExportConfigsCache();

    try {
        const format = elements['export-format-select'];
        const textarea = elements['modal-textarea'];
        const action = elements['data-modal-action-btn'];
        openModal('export');
        assert.equal(format.value, 'socialcalc');
        assert.equal(textarea.value, 'socialcalc data');
        assert.equal(configRequests, 0);
        assert.equal(sgmlRequests, 0);

        format.value = 'sgml';
        await handleExportFormatChange();
        assert.equal(textarea.value, 'sgml data');
        assert.equal(configRequests, 1);
        assert.equal(sgmlRequests, 1);

        format.value = 'xlsx';
        await handleExportFormatChange();
        assert.equal(action.textContent, 'Download Excel');
        assert.match(textarea.value, /download the Excel/);

        openModal('export');
        assert.equal(format.value, 'socialcalc');
        assert.equal(textarea.value, 'socialcalc data');
        assert.equal(action.textContent, 'Copy to Clipboard');
        assert.equal(sgmlRequests, 1);
    } finally {
        globalThis.document = previousDocument;
        configureUiHost(null);
        resetExportConfigsCache();
    }
});
