const deploymentId = 'AKfycbyox0MigG398IJMHG_Q8eBDunfGQRlODYxWSKUO5_8vzMRpeHXNfDm1jVW4VESx2pRVpA';
const projectsApi = 'https://script.googleapis.com/v1/projects/';
const driveFilesApi = 'https://www.googleapis.com/drive/v3/files';
const knownProject = JSON.parse(process.env.CLASP_JSON || '{}').scriptId;

if (process.argv[2] !== 'preflight') throw new Error('This inspection is read-only');

const oauth = JSON.parse(process.env.CLASPRC_JSON || '{}').tokens?.default;
if (!oauth?.refresh_token) throw new Error('The existing Apps Script authorization is missing');
const refresh = await fetch('https://oauth2.googleapis.com/token', {
  method: 'POST',
  body: new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: oauth.client_id,
    client_secret: oauth.client_secret,
    refresh_token: oauth.refresh_token
  }),
  signal: AbortSignal.timeout(15000)
});
if (!refresh.ok) throw new Error('Google OAuth refresh failed with HTTP ' + refresh.status);
const {access_token: token} = await refresh.json();

async function read(url, description, optional = false) {
  const response = await fetch(url, {headers: {Authorization: 'Bearer ' + token},
    signal: AbortSignal.timeout(20000)});
  if (optional && (response.status === 403 || response.status === 404)) return null;
  if (!response.ok) throw new Error(description + ' returned HTTP ' + response.status);
  return response.json();
}

async function deploymentIn(project, optional = true) {
  return read(projectsApi + encodeURIComponent(project) + '/deployments/' + deploymentId,
    'Read the specified deployment metadata', optional);
}

let project = knownProject;
let deployment = project && await deploymentIn(project);
if (deployment?.deploymentId !== deploymentId) {
  // Only inspect deployment metadata until the supplied URL is matched. Never download other projects' source.
  const conditions = [
    'trashed = false',
    "mimeType = 'application/vnd.google-apps.script'",
    "(name contains '入会' or name contains '会員' or name contains '計算書' or name contains 'TFG' or name contains '下書き' or name contains 'Join')"
  ];
  const query = new URLSearchParams({q: conditions.join(' and '), fields:'files(id),nextPageToken', pageSize:'50'});
  const page = await read(driveFilesApi + '?' + query, 'Search Drive metadata for enrollment script projects');
  console.log('enrollment_project_metadata_candidates=' + page.files.length + '; more=' + Boolean(page.nextPageToken));
  for (const f of page.files) {
    const match = await deploymentIn(f.id);
    if (match?.deploymentId === deploymentId) {
      project = f.id;
      deployment = match;
      break;
    }
  }
}
if (deployment?.deploymentId !== deploymentId || !Number.isInteger(deployment.deploymentConfig?.versionNumber)) {
  throw new Error('The supplied deployment could not be mapped to an accessible matching Apps Script project');
}
const version = deployment.deploymentConfig.versionNumber;
const projectUrl = projectsApi + encodeURIComponent(project);
const uniqueEntry = (deployment.entryPoints || []).find(e => e.entryPointType === 'WEB_APP');
if (!uniqueEntry?.webApp?.url?.endsWith('/s/' + deploymentId + '/exec')) {
  throw new Error('The deployment does not identify the supplied web application');
}
console.log('specified_deployment_verified=true; version=' + version);
const [head, active] = await Promise.all([
  read(projectUrl + '/content', 'Read the matched project editor version'),
  read(projectUrl + '/content?versionNumber=' + version, 'Read the matched project published version')
]);
const serial = data => JSON.stringify(data.files.map(({name, type, source}) => [name, type, source])
  .sort(([a], [b]) => a.localeCompare(b)));
console.log('editor_matches_published=' + (serial(head) === serial(active)));
for (const [label, data] of [['published', active], ['editor', head]]) {
  const modules = data.files.filter(f => f.type === 'SERVER_JS' &&
    /\bfunction buildPlanText\s*\(/.test(f.source));
  const drafts = data.files.filter(f => f.type === 'SERVER_JS' &&
    /\bfunction createJoinDraft\s*\(/.test(f.source));
  const mailPlan = modules[0]?.source.match(/function buildPlanText\s*\([^)]*\)\s*\{[\s\S]*?^\}/m)?.[0] || '';
  console.log(JSON.stringify({
    label, files: data.files.length, mail_builder_count: modules.length, draft_writer_count: drafts.length,
    builder_and_writer_same_file: modules.length === 1 && drafts.length === 1 && modules[0] === drafts[0],
    mail_plan_hardcodes_november: mailPlan.includes('秋の超得プラスキャンペーン'),
    monthly_calculation_exists: data.files.some(f => f.source.includes('function latestJoinCalculation_(') &&
      f.source.includes('2026年末感謝プラスキャンペーン')),
    writer_uses_raw_start_date_column: drafts[0]?.source.includes('data[10]'),
    writer_uses_latest_pdf: drafts[0]?.source.includes('createLatestJoinPdf_(')
  }));
}
