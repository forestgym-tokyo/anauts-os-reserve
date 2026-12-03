import {patchEnrollmentCampaign, verifyEnrollmentCampaign} from './tfg-standalone-enrollment-campaign-patch.mjs';

const deploymentId = 'AKfycbyox0MigG398IJMHG_Q8eBDunfGQRlODYxWSKUO5_8vzMRpeHXNfDm1jVW4VESx2pRVpA';
const projectsApi = 'https://script.googleapis.com/v1/projects/';
const driveFilesApi = 'https://www.googleapis.com/drive/v3/files';
const knownProject = JSON.parse(process.env.CLASP_JSON || '{}').scriptId;

const phase = process.argv[2];
if (!['preflight', 'deploy'].includes(phase)) throw new Error('Choose preflight or deploy');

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

async function request(url, description, {method = 'GET', body, optional = false} = {}) {
  const response = await fetch(url, {
    method,
    headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000)});
  if (optional && (response.status === 403 || response.status === 404)) return null;
  if (!response.ok) throw new Error(description + ' returned HTTP ' + response.status);
  return response.json();
}

const read = (url, description, optional = false) => request(url, description, {optional});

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
const webEntry = (deployment.entryPoints || []).find(e => e.entryPointType === 'WEB_APP');
const publicUrl = webEntry?.webApp?.url;
if (!publicUrl?.endsWith('/s/' + deploymentId + '/exec')) {
  throw new Error('The deployment does not identify the supplied web application');
}
console.log('specified_deployment_verified=true; version=' + version);
const [head, active] = await Promise.all([
  read(projectUrl + '/content', 'Read the matched project editor version'),
  read(projectUrl + '/content?versionNumber=' + version, 'Read the matched project published version')
]);
const writableFiles = data => data.files.map(({name, type, source}) => ({name, type, source}));
const serial = data => JSON.stringify(writableFiles(data).map(({name, type, source}) => [name, type, source])
  .sort(([a], [b]) => a.localeCompare(b)));
if (serial(head) !== serial(active)) throw new Error('The editor has unpublished changes in the specified project');
const modules = head.files.filter(f => f.type === 'SERVER_JS');
if (modules.length !== 1 || !modules[0].source.includes('function createJoinDraft(') ||
    !modules[0].source.includes('function latestJoinCalculation_(')) {
  throw new Error('The specified project no longer matches the verified draft application');
}


const module = modules[0];
let alreadyCorrect = false;
try { verifyEnrollmentCampaign(module.source); alreadyCorrect = true; } catch (_) {}

if (alreadyCorrect) {
  console.log('The active version already passes the campaign checks. No release needed.');
} else {
  const patched = patchEnrollmentCampaign(module.source);
  verifyEnrollmentCampaign(patched);
  const original = {files: writableFiles(head)};
  const staged = {files: original.files.map(f => f.name === module.name ? {...f, source: patched} : f)};
  if (staged.files.filter((f, i) => f.source !== original.files[i].source).length !== 1) {
    throw new Error('The change must affect only the mail script');
  }
  let pageToken, versions = 0;
  do {
    const query = new URLSearchParams({pageSize: '50'});
    if (pageToken) query.set('pageToken', pageToken);
    const page = await read(projectUrl + '/versions?' + query, 'Check version capacity for this app');
    versions += (page.versions || []).length;
    pageToken = page.nextPageToken;
  } while (pageToken);
  if (versions >= 200) throw new Error('The specified app has reached the Apps Script version limit');
  console.log('preflight_passed=true; existing_versions=' + versions +
    '; changed_files=1; registry_and_card_pending_verified=true; December_31_title_matches_pdf=true');

  if (phase === 'deploy') {
    const [latest, latestDeployment] = await Promise.all([
      read(projectUrl + '/content', 'Recheck the editor immediately before the release'),
      deploymentIn(project, false)
    ]);
    if (latestDeployment.deploymentConfig.versionNumber !== version || serial(latest) !== serial(original)) {
      throw new Error('The source or deployment changed during preflight');
    }
    const deploymentPath = projectUrl + '/deployments/' + deploymentId;
    const update = (versionNumber, config = deployment.deploymentConfig) =>
      request(deploymentPath, 'Update the specified deployment', {
        method: 'PUT', body: {deploymentConfig: {...config, versionNumber}}
      });
    const writeSource = (files, label) => request(projectUrl + '/content', label, {method: 'PUT', body: files});
    let newVersion;
    try {
      await writeSource(staged, 'Apply the verified email title correction');
      const saved = await read(projectUrl + '/content', 'Verify saved source');
      if (serial(saved) !== serial(staged)) throw new Error('Saved source differs from the verified change');
      const created = await request(projectUrl + '/versions', 'Create the corrected mail version', {
        method: 'POST', body: {description: 'Use the calculation start month for the enrollment email campaign'}
      });
      newVersion = created.versionNumber;
      if (!Number.isInteger(newVersion) || newVersion <= version) throw new Error('Unexpected new version');
      const snapshot = await read(projectUrl + '/content?versionNumber=' + newVersion, 'Verify the new version source');
      if (serial(snapshot) !== serial(staged)) throw new Error('The new version differs from the verified change');
      await update(newVersion);
      const published = await deploymentIn(project, false);
      if (published.deploymentConfig.versionNumber !== newVersion) throw new Error('Release version check failed');
      const currentEntry = published.entryPoints.find(e => e.entryPointType === 'WEB_APP')?.webApp;
      if (currentEntry?.url !== publicUrl || JSON.stringify(currentEntry.entryPointConfig) !==
          JSON.stringify(webEntry.webApp.entryPointConfig)) throw new Error('The app URL or access configuration changed');
      const page = await fetch(publicUrl, {redirect: 'follow', signal: AbortSignal.timeout(20000)});
      const html = await page.text();
      if (!page.ok || !html.includes('入会メール下書き作成') || !html.includes('createJoinDraft')) {
        throw new Error('The published draft app did not load after release');
      }
      console.log('release_verified=true; previous_version=' + version + '; published_version=' + newVersion);
    } catch (error) {
      try {
        const current = await deploymentIn(project, false);
        if (current.deploymentConfig.versionNumber === newVersion) {
          await update(version);
        } else if (current.deploymentConfig.versionNumber !== version) {
          throw new Error('The app was redeployed during the release');
        }
        const currentSource = await read(projectUrl + '/content', 'Check editor before rollback');
        if (serial(currentSource) === serial(staged)) {
          await writeSource(original, 'Restore the original source after a failed release');
        }
        console.log('failed_release_checked_against_previous_version=' + version);
      } catch (_) {
        console.error('Rollback could not be verified for the specified app');
      }
      throw error;
    }
  }
}
