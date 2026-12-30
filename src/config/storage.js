import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import config, { bundled, installRoot, validateConfig } from "./index.js";

// A legacy database may have uncheckpointed WAL records and machine-scoped
// credentials. Never copy just the main file, or silently create a new identity.
export function checkLegacyStorage(root, dataDir, isBundle) {
    const paths = [root, path.join(root, "src")];
    if (isBundle) paths.push(path.dirname(root), path.resolve(root, "../.."));
    for (const dir of new Set(paths)) {
        if (!path.relative(dir, dataDir)) throw new Error("Data and application paths overlap");
        for (const name of ["agent.db", "agent.db-wal"]) {
            try {
                if (fs.statSync(path.join(dir, name)).size > 0) {
                    throw new Error("Legacy storage requires reconciliation");
                }
            } catch (err) {
                if (err.code !== "ENOENT") throw err;
            }
        }
    }
}

// Apply a private ACL only on creation. Never change ownership or permissions
// on an operator-supplied existing directory. Reject broad grants instead.
const aclScript = `
$ErrorActionPreference = 'Stop'
foreach ($target in @($env:EMS_PRIVATE_ROOT, [IO.Path]::Combine($env:EMS_PRIVATE_ROOT, "backups"))) {
$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$allowed = @($user.Value, 'S-1-5-18', 'S-1-5-32-544')
if (![IO.Directory]::Exists($target)) {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($sid in $allowed) {
        $principal = [Security.Principal.SecurityIdentifier]::new($sid)
        $rule = [Security.AccessControl.FileSystemAccessRule]::new($principal, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    [void][IO.Directory]::CreateDirectory($target, $acl)
}
# Avoid loading the PowerShell Security module on every agent startup.
$acl = [IO.Directory]::GetAccessControl($target)
if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { exit 2 }
foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed) { exit 3 }
}
}
`;

let ready = false;
export function prepareStorage() {
    if (ready) return;
    validateConfig();
    const dir = config.dataDir;
    checkLegacyStorage(installRoot, dir, bundled);
    const relative = path.relative(installRoot, dir);
    if (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)) {
        throw new Error("EMS_DATA_DIR must be outside the application directory");
    }
    for (const item of [dir, config.logging.dir, path.join(dir, "backups"),
        ...["agent.db", "agent.db-wal", "agent.db-shm"].map(name => path.join(dir, name))]) {
        if (fs.lstatSync(item, { throwIfNoEntry: false })?.isSymbolicLink()) {
            throw new Error("Linked storage paths are not supported");
        }
    }
    if (process.platform === "win32") {
        const { SystemRoot, TEMP, TMP, USERPROFILE } = process.env;
        execFileSync(path.join(SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
            ["-NoProfile", "-NonInteractive", "-Command", aclScript], {
            windowsHide: true, timeout: 15000, stdio: "ignore",
            env: { SystemRoot, TEMP, TMP, USERPROFILE, EMS_PRIVATE_ROOT: dir },
        });
    } else {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
    ready = true;
}
