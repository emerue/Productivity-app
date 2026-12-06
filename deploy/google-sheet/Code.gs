/**
 * Frog → Google Sheet (one-way). Paste into the sheet's Extensions → Apps Script,
 * set the Script Property FROG_SECRET, then deploy as a web app
 * (Execute as: Me, Who has access: Anyone). Steps: deploy/google-sheet/README.md.
 *
 * The Frog server POSTs JSON: { secret, kind: "tasks" | "lists", rows: [ { task_id, … } ] }
 * (one task may also be sent as { row: {…} }). Rows are upserted by key: an existing
 * row is replaced, a new one appended. Rows are never removed; a deleted task
 * arrives with deleted = true. Replies are JSON { ok, … } (Apps Script can't set
 * HTTP status codes).
 */

var SHEETS = {
  tasks: {
    name: 'Tasks',
    key: 'task_id',
    columns: [
      'task_id',
      'title',
      'tags',
      'status',
      'due_date',
      'created_at',
      'completed_at',
      'updated_at',
      'deleted',
      'quadrant',
      'important',
      'in_my_day',
      'time_spent_minutes',
      'estimate_minutes',
      'due_time',
    ],
    dates: ['due_date'],
    times: ['created_at', 'completed_at', 'updated_at'],
  },
  lists: {
    name: 'Lists',
    key: 'list_id',
    columns: [
      'list_id',
      'name',
      'focus',
      'goal',
      'why',
      'period_end',
      'open_tasks',
      'done_this_period',
      'deleted',
      'order',
    ],
    dates: ['period_end'],
    times: [],
  },
};

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e && e.postData ? e.postData.contents : '');
  } catch (err) {
    return reply({ ok: false, error: 'Body is not JSON' });
  }
  var secret = PropertiesService.getScriptProperties().getProperty('FROG_SECRET');
  if (!secret) return reply({ ok: false, error: 'FROG_SECRET is not set in Script Properties' });
  if (!body || typeof body.secret !== 'string' || !safeEqual(body.secret, secret)) {
    return reply({ ok: false, error: 'Unauthorized' });
  }
  var spec = SHEETS[body.kind];
  if (!spec) return reply({ ok: false, error: 'Unknown kind: ' + body.kind });
  var rows = Array.isArray(body.rows) ? body.rows : body.row ? [body.row] : [];

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(spec.name) || ss.insertSheet(spec.name);
    var values = sheet.getLastRow() === 0 ? [] : sheet.getDataRange().getValues();
    var result = upsertValues(values, spec, rows, ss.getSpreadsheetTimeZone());
    sheet.getRange(1, 1, result.values.length, spec.columns.length).setValues(result.values);
    if (sheet.getFrozenRows() === 0) sheet.setFrozenRows(1);
    return reply({ ok: true, updated: result.updated, appended: result.appended });
  } finally {
    lock.releaseLock();
  }
}

/** Health check: opening the web app URL in a browser shows this. */
function doGet() {
  return reply({ ok: true, service: 'frog-sheet' });
}

/**
 * Pure upsert on a 2D array (header row first). Keeps only the spec's columns,
 * so extra columns you add to the right are left alone by setValues.
 */
function upsertValues(values, spec, rows, timeZone) {
  var width = spec.columns.length;
  var table = [spec.columns.slice()];
  for (var r = 1; r < values.length; r++) {
    var line = values[r].slice(0, width);
    while (line.length < width) line.push('');
    table.push(line);
  }
  var index = {};
  for (var i = 1; i < table.length; i++) {
    if (table[i][0] !== '') index[String(table[i][0])] = i;
  }
  var updated = 0;
  var appended = 0;
  for (var k = 0; k < rows.length; k++) {
    var row = rows[k];
    var id = row && row[spec.key];
    if (!id) continue;
    var cells = spec.columns.map(function (c) {
      return toCell(spec, c, row[c], timeZone);
    });
    if (Object.prototype.hasOwnProperty.call(index, String(id))) {
      table[index[String(id)]] = cells;
      updated++;
    } else {
      index[String(id)] = table.length;
      table.push(cells);
      appended++;
    }
  }
  return { values: table, updated: updated, appended: appended };
}

/** Dates become real date cells (so formulas can compare them); text can't become a formula. */
function toCell(spec, column, value, timeZone) {
  if (value === null || value === undefined) return '';
  if (spec.dates.indexOf(column) >= 0 && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Utilities.parseDate(value, timeZone || 'Africa/Lagos', 'yyyy-MM-dd');
  }
  if (spec.times.indexOf(column) >= 0) {
    var d = new Date(value);
    return isNaN(d.getTime()) ? String(value) : d;
  }
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
  return value;
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

/**
 * Run once from the editor (select setupDashboard → Run). Creates the "Tasks"
 * header and a formula-only "Dashboard". Safe to run again: it rewrites the
 * Dashboard's formulas and touches nothing else.
 */
function setupDashboard() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  for (var kind in SHEETS) {
    var spec = SHEETS[kind];
    var sheet = ss.getSheetByName(spec.name) || ss.insertSheet(spec.name);
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, spec.columns.length).setValues([spec.columns]);
      sheet.setFrozenRows(1);
    }
  }
  var dash = ss.getSheetByName('Dashboard') || ss.insertSheet('Dashboard', 0);
  dash.clear();
  var cells = dashboardFormulas();
  for (var a1 in cells) dash.getRange(a1).setFormula(cells[a1]);
  dash.getRangeList(['A3', 'G3', 'J3', 'M3', 'Q3', 'V3']).setFontWeight('bold');
  dash.getRange('A4:E4').setFontWeight('bold');
  dash.getRange('A1').setFontSize(14).setFontWeight('bold');
}

/**
 * Cell → formula (en-US syntax, as Apps Script requires). Blocks sit side by
 * side and spill downwards: Focus lists (A–E), open per list (G–H), this week
 * (J–K), overdue (M–O), Acecore (Q–T), time spent per list (V–W).
 */
function dashboardFormulas() {
  var live = 'Tasks!I2:I=FALSE';
  return {
    A1: '="Frog dashboard"',
    A2: '="Updated "&TEXT(NOW(),"ddd d mmm, HH:mm")',

    A3: '="Focus lists"',
    A4: '="List"',
    B4: '="Goal"',
    C4: '="Days left"',
    D4: '="Open"',
    E4: '="Done this period"',
    // One row per live focus list in Frog's order; days left = period end − today.
    A5:
      '=IFERROR(ARRAYFORMULA(CHOOSECOLS(SORT(FILTER({Lists!B2:B,Lists!D2:D,' +
      'IF(Lists!F2:F="","",Lists!F2:F-TODAY()),Lists!G2:G,Lists!H2:H,Lists!J2:J},' +
      'Lists!C2:C=TRUE,Lists!I2:I=FALSE),6,TRUE),1,2,3,4,5)),"No focus lists yet")',

    G3: '="Open tasks per list"',
    G4:
      "=IFERROR(QUERY(Tasks!A1:L,\"select C, count(A) where D = 'open' and I = false " +
      "group by C order by count(A) desc label C 'List', count(A) 'Open'\",1),\"No open tasks\")",

    J3: '="This week"',
    J4: '="Completed"',
    K4:
      '=COUNTIFS(Tasks!D2:D,"done",Tasks!I2:I,FALSE,' +
      'Tasks!G2:G,">="&(TODAY()-WEEKDAY(TODAY(),3)))',
    J5: '="Overdue"',
    K5: '=COUNTIFS(Tasks!D2:D,"open",Tasks!I2:I,FALSE,Tasks!E2:E,"<"&TODAY())',
    J6: '="In My Day"',
    K6: '=COUNTIFS(Tasks!L2:L,TRUE)',
    J7: '="Open"',
    K7: '=COUNTIFS(Tasks!D2:D,"open",Tasks!I2:I,FALSE)',

    M3: '="Overdue tasks"',
    M4:
      '=IFERROR(SORT(FILTER({Tasks!B2:B,Tasks!C2:C,Tasks!E2:E},Tasks!D2:D="open",' +
      live +
      ',Tasks!E2:E<>"",Tasks!E2:E<TODAY()),3,TRUE),"No overdue tasks")',

    Q3: '="Acecore"',
    Q4:
      '=IFERROR(SORT(FILTER({Tasks!B2:B,Tasks!D2:D,Tasks!E2:E,Tasks!J2:J},Tasks!C2:C="Acecore",' +
      live +
      '),2,FALSE,3,TRUE),"No Acecore tasks yet")',

    V3: '="Time spent per list (hours)"',
    V4:
      '=IFERROR(QUERY(Tasks!A1:O,"select C, sum(M)/60 where M > 0 and I = false ' +
      "group by C order by sum(M)/60 desc label C 'List', sum(M)/60 'Hours'\",1),\"No time logged yet\")",
  };
}
