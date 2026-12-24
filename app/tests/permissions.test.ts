import { test, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { LibraryService } from '../main/library/service.js';

test('real Windows write denial during initialization preserves the active library', async () => {
  mkdirSync('artifacts', { recursive: true });
  const parent = mkdtempSync(path.resolve('artifacts/permission-'));
  const profile = path.join(parent, 'profile'), original = path.join(parent, 'original'), denied = path.join(parent, 'denied');
  for (const dir of [profile, original, denied]) mkdirSync(dir);
  const service = new LibraryService(profile);
  const state = await service.activate(original, 'create');
  const pointer = readFileSync(path.join(profile, 'active-library.json'));
  const run = (script: string, sddl = '') => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script], {
    encoding: 'utf8', windowsHide: true, env: { ...process.env, ICHLESE_ACL_TARGET: denied, ICHLESE_ORIGINAL_SDDL: sddl },
  }).trim();
  const saved = run("$acl=([IO.DirectoryInfo]::new($env:ICHLESE_ACL_TARGET)).GetAccessControl(); $acl.Sddl");
  try {
    run("$acl=([IO.DirectoryInfo]::new($env:ICHLESE_ACL_TARGET)).GetAccessControl(); $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,[Security.AccessControl.FileSystemRights]::Write,[Security.AccessControl.AccessControlType]::Deny); $acl.AddAccessRule($rule); ([IO.DirectoryInfo]::new($env:ICHLESE_ACL_TARGET)).SetAccessControl($acl)");
    await expect(service.activate(denied, 'create')).rejects.toThrow();
    expect(service.current()).toEqual(state);
    expect(readFileSync(path.join(profile, 'active-library.json'))).toEqual(pointer);
    expect(readdirSync(denied)).toEqual([]);
  } finally {
    run("$acl=([IO.DirectoryInfo]::new($env:ICHLESE_ACL_TARGET)).GetAccessControl(); $acl.SetSecurityDescriptorSddlForm($env:ICHLESE_ORIGINAL_SDDL,[Security.AccessControl.AccessControlSections]::Access); ([IO.DirectoryInfo]::new($env:ICHLESE_ACL_TARGET)).SetAccessControl($acl)", saved);
    service.close();
  }
}, 30000);
