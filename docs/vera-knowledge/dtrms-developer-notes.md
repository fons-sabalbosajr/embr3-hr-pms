# DTRMS developer notes

How-to help for DTRMS (Daily Time Record Management System, EMB Region III HR), for DTRMS developers. Each section answers one question and names the page, tab and buttons to use. Originally exported from the retired built-in VERA (server/utils/veraKnowledge.js); this file is now the source.

## Developer

### Where is payroll actually computed?

There is one authoritative path. `server/utils/payrollEngine.js` holds the computation; `server/controllers/payrollController.js` gathers the inputs (employees, biometric logs, DTR resolutions, holidays, suspensions, trainings, WFH, deductions) and calls it; the API returns the result; and the React pages, the Excel export and every PDF/DOCX report render that result without recomputing anything. `server/utils/payrollSettings.js` holds the configurable rules and the mapping from the reference workbook to each rule. The engine is covered by tests that assert values taken directly from that workbook.

Search terms: where is payroll computed, payroll computed, payroll engine, computation path, authoritative path, single source of truth, which module, which file, engine, architecture, payroll path, code, module, controller.
