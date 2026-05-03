#!/usr/bin/env node

/**
 * Hermes Talaria
 * Give Hermes lighter sandals.
 *
 * Creates a Hermes profile and sandalyzes only that profile's skills folder:
 *   ~/.hermes/profiles/<profile>/skills
 *
 * It does NOT mutate ~/.hermes/skills.
 *
 * Final policy:
 *   Active skills keep only:
 *     - autonomous-ai-agents/hermes-agent
 *     - github/*
 *     - mcp/native-mcp
 *     - software-development/*
 *
 *   Everything else becomes profile-local heavy or disabled.
 *
 *   Profile config also gets trimmed to reduce default tool/runtime bloat:
 *     - toolsets disabled by default
 *     - memory, curator, checkpoints, STT disabled
 *     - delegation orchestration disabled
 *     - model catalog disabled
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execSync } = require("child_process");

const DEFAULT_PROFILE = "talaria";

const CORE_TOP_LEVEL = [
  "github",
  "software-development",
];

const CORE_RELATIVE = [
  "autonomous-ai-agents/hermes-agent",
  "mcp/native-mcp",
];

const DISABLED_RELATIVE = [
  "autonomous-ai-agents/codex",
  "autonomous-ai-agents/opencode",
  "autonomous-ai-agents/claude-code",
  "data-science/jupyter-live-kernel",
  "smart-home/openhue",
  "media/gif-search",
  "media/songsee",
  "apple/apple-notes",
  "apple/apple-reminders",
  "apple/imessage",
  "productivity/notion",
];

function printHelp() {
  console.log(`
Hermes Talaria
Give Hermes lighter sandals.

Usage:
  hermes-talaria
  hermes-talaria -n NewProfile
  hermes-talaria --name NewProfile
  hermes-talaria --dry-run
  hermes-talaria -n NewProfile --force

Options:
  -n, --name <name>   Profile name to create. Defaults to "talaria".
  --dry-run           Show what would happen without changing files.
  --force             Allow operating on an existing profile folder.
  --no-profile-create Skip "hermes profile create". Useful if Hermes CLI differs.
  --no-model-setup    Skip the final "<profile> model" Hermes setup step.
  -h, --help          Show help.

What it does:
  1. Creates a Hermes profile.
  2. Copies ~/.hermes/skills into ~/.hermes/profiles/<profile>/skills.
  3. Keeps only a minimal active skill set.
  4. Moves useful-but-heavy/non-core skills into profile-local skills-heavy.
  5. Moves known low-value skills into profile-local skills-disabled.
  6. Creates profile-local skills-custom.
  7. Writes a README with rollback notes.
  8. Launches Hermes model setup for the new profile.

It does NOT modify ~/.hermes/skills.
`);
}

function parseArgs(argv) {
  const args = {
    name: DEFAULT_PROFILE,
    dryRun: false,
    force: false,
    createProfile: true,
    runModelSetup: true,
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];

    if (a === "-h" || a === "--help") {
      printHelp();
      process.exit(0);
    }

    if (a === "-n" || a === "--name") {
      const val = argv[++i];
      if (!val) die("Missing value after " + a);
      args.name = sanitizeProfileName(val);
      continue;
    }

    if (a === "--dry-run") {
      args.dryRun = true;
      continue;
    }

    if (a === "--force") {
      args.force = true;
      continue;
    }

    if (a === "--no-profile-create") {
      args.createProfile = false;
      continue;
    }

    if (a === "--no-model-setup") {
      args.runModelSetup = false;
      continue;
    }

    die("Unknown argument: " + a);
  }

  return args;
}

function sanitizeProfileName(name) {
  const trimmed = String(name).trim();
  if (!trimmed) die("Profile name cannot be empty.");

  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    die("Profile name may only contain letters, numbers, dot, underscore, and dash.");
  }

  if (trimmed === "." || trimmed === "..") {
    die("Invalid profile name.");
  }

  return trimmed;
}

function die(msg) {
  console.error("❌ " + msg);
  process.exit(1);
}

function info(msg) {
  console.log("• " + msg);
}

function run(cmd, opts = {}) {
  if (opts.dryRun) {
    console.log("[dry-run] " + cmd);
    return "";
  }

  try {
    return execSync(cmd, { stdio: opts.capture ? "pipe" : "inherit", encoding: "utf8" });
  } catch (err) {
    if (opts.optional) {
      console.warn("⚠️  Optional command failed:", cmd);
      return "";
    }
    throw err;
  }
}

function ensureDir(dir, dryRun) {
  if (dryRun) {
    console.log("[dry-run] mkdir -p " + dir);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
}

function exists(p) {
  return fs.existsSync(p);
}

function copyDir(src, dest, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] copy ${src} -> ${dest}`);
    return;
  }

  if (!exists(src)) die("Source does not exist: " + src);

  fs.cpSync(src, dest, {
    recursive: true,
    force: false,
    errorOnExist: false,
  });
}

function moveRelativeIfExists(profileSkillsDir, relPath, destRoot, dryRun) {
  const src = path.join(profileSkillsDir, relPath);
  if (!exists(src)) return false;

  const dest = path.join(destRoot, relPath);
  const destParent = path.dirname(dest);

  if (exists(dest)) {
    info(`Already exists, skipping: ${dest}`);
    return false;
  }

  if (dryRun) {
    console.log(`[dry-run] mkdir -p ${destParent}`);
    console.log(`[dry-run] mv ${src} ${dest}`);
    return true;
  }

  fs.mkdirSync(destParent, { recursive: true });
  fs.renameSync(src, dest);
  return true;
}

function moveTopLevelIfExists(profileSkillsDir, name, destRoot, dryRun) {
  const src = path.join(profileSkillsDir, name);
  if (!exists(src)) return false;

  const dest = path.join(destRoot, name);

  if (exists(dest)) {
    info(`Already exists, skipping: ${dest}`);
    return false;
  }

  if (dryRun) {
    console.log(`[dry-run] mv ${src} ${dest}`);
    return true;
  }

  fs.renameSync(src, dest);
  return true;
}

function removeDirIfEmpty(dir, dryRun) {
  if (!exists(dir)) return false;
  const children = fs.readdirSync(dir);
  if (children.length > 0) return false;

  if (dryRun) {
    console.log(`[dry-run] rmdir ${dir}`);
    return true;
  }

  fs.rmdirSync(dir);
  return true;
}

function removeDescriptionOnlyDirs(root, dryRun) {
  if (!exists(root)) return 0;

  let removed = 0;
  const entries = fs.readdirSync(root, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const dir = path.join(root, entry.name);
    const children = fs.readdirSync(dir);

    const descriptionOnly =
      children.length === 1 &&
      children[0] === "DESCRIPTION.md";

    const empty =
      children.length === 0;

    if (descriptionOnly || empty) {
      if (dryRun) {
        console.log(`[dry-run] remove description-only/empty dir ${dir}`);
      } else {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      removed++;
    }
  }

  return removed;
}

function writeFile(file, content, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] write ${file}`);
    return;
  }
  fs.writeFileSync(file, content, "utf8");
}

function getHermesHome() {
  return process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
}

function listTopLevelDirs(dir) {
  if (!exists(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory())
    .map(d => d.name);
}

function isCoreTopLevel(name) {
  return CORE_TOP_LEVEL.includes(name) || ["autonomous-ai-agents", "mcp"].includes(name);
}

function keepOnlyCoreRelative(profileSkills, heavyDir, disabledDir, dryRun) {
  let movedDisabled = 0;

  // First move known low-value relative skills into disabled.
  for (const rel of DISABLED_RELATIVE) {
    const moved = moveRelativeIfExists(profileSkills, rel, disabledDir, dryRun);
    if (moved) movedDisabled++;
  }

  // Move non-core children of autonomous-ai-agents into heavy.
  const aaaDir = path.join(profileSkills, "autonomous-ai-agents");
  if (exists(aaaDir)) {
    for (const child of fs.readdirSync(aaaDir, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const rel = `autonomous-ai-agents/${child.name}`;
      if (!CORE_RELATIVE.includes(rel)) {
        moveRelativeIfExists(profileSkills, rel, heavyDir, dryRun);
      }
    }
  }

  // Move non-core children of mcp into heavy.
  const mcpDir = path.join(profileSkills, "mcp");
  if (exists(mcpDir)) {
    for (const child of fs.readdirSync(mcpDir, { withFileTypes: true })) {
      if (!child.isDirectory()) continue;
      const rel = `mcp/${child.name}`;
      if (!CORE_RELATIVE.includes(rel)) {
        moveRelativeIfExists(profileSkills, rel, heavyDir, dryRun);
      }
    }
  }

  // Clean empty parent dirs if only DESCRIPTION.md remains; this is okay.
  return movedDisabled;
}


function patchProfileConfig(profileRoot, profileName, dryRun) {
  const candidates = [
    path.join(profileRoot, "config.yaml"),
    path.join(profileRoot, "config.yml"),
  ];

  const configPath = candidates.find(exists);
  const defaultConfigPath = path.join(profileRoot, "config.yaml");

  if (!configPath) {
    info("No profile config found. Writing lean profile config.yaml.");
    writeFile(defaultConfigPath, recommendedConfigPatch(profileName), dryRun);
    return true;
  }

  if (dryRun) {
    console.log(`[dry-run] patch profile config ${configPath}`);
    return true;
  }

  let yaml = fs.readFileSync(configPath, "utf8");

  yaml = upsertTopLevelScalar(yaml, "toolsets", "[]");
  yaml = upsertTopLevelScalar(yaml, "honcho", "null");

  yaml = upsertNestedScalar(yaml, ["agent", "reasoning_effort"], "low");
  yaml = upsertNestedScalar(yaml, ["agent", "disabled_toolsets"], "[hermes-cli]");
  yaml = upsertNestedScalar(yaml, ["display", "personality"], "concise");
  yaml = upsertNestedScalar(yaml, ["display", "show_reasoning"], "false");
  yaml = upsertNestedScalar(yaml, ["prompt_caching", "cache_ttl"], "60m");
  yaml = upsertNestedScalar(yaml, ["checkpoints", "enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["memory", "memory_enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["memory", "user_profile_enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["delegation", "orchestrator_enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["delegation", "max_concurrent_children"], "0");
  yaml = upsertNestedScalar(yaml, ["curator", "enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["stt", "enabled"], "false");
  yaml = upsertNestedScalar(yaml, ["model_catalog", "enabled"], "false");

  yaml = upsertSkillsExternalDirs(yaml, profileName);

  fs.writeFileSync(configPath, yaml, "utf8");
  return true;
}

function recommendedConfigPatch(profileName) {
  return `# Hermes Talaria recommended profile patch

toolsets: []

agent:
  reasoning_effort: low
  disabled_toolsets: [hermes-cli]

display:
  personality: concise
  show_reasoning: false

checkpoints:
  enabled: false

memory:
  memory_enabled: false
  user_profile_enabled: false

delegation:
  orchestrator_enabled: false
  max_concurrent_children: 0

curator:
  enabled: false

stt:
  enabled: false

model_catalog:
  enabled: false

prompt_caching:
  cache_ttl: 60m

honcho: null

skills:
  external_dirs:
    - ~/.hermes/profiles/${profileName}/skills-custom
    # - ~/.hermes/profiles/${profileName}/skills-heavy
  template_vars: true
  inline_shell: false
  inline_shell_timeout: 10
`;
}

function upsertTopLevelScalar(yaml, key, value) {
  const re = new RegExp(`^${escapeRegExp(key)}:\\s*.*$`, "m");
  if (re.test(yaml)) {
    return yaml.replace(re, `${key}: ${value}`);
  }
  return `${key}: ${value}\n${yaml}`;
}

function upsertNestedScalar(yaml, pathParts, value) {
  const [section, key] = pathParts;
  const sectionRe = new RegExp(`^${escapeRegExp(section)}:\\s*$`, "m");

  if (!sectionRe.test(yaml)) {
    return `${yaml.trimEnd()}\n${section}:\n  ${key}: ${value}\n`;
  }

  const lines = yaml.split("\n");
  const start = lines.findIndex(line => line.match(new RegExp(`^${escapeRegExp(section)}:\\s*$`)));
  if (start === -1) return yaml;

  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[A-Za-z0-9_-]+:\s*/.test(lines[i])) {
      end = i;
      break;
    }
  }

  const block = lines.slice(start, end);
  const keyRe = new RegExp(`^\\s+${escapeRegExp(key)}:\\s*.*$`);
  const idx = block.findIndex(line => keyRe.test(line));

  if (idx >= 0) {
    block[idx] = `  ${key}: ${value}`;
  } else {
    block.push(`  ${key}: ${value}`);
  }

  return [...lines.slice(0, start), ...block, ...lines.slice(end)].join("\n");
}

function upsertSkillsExternalDirs(yaml, profileName) {
  const desired = `skills:
  external_dirs:
    - ~/.hermes/profiles/${profileName}/skills-custom
    # - ~/.hermes/profiles/${profileName}/skills-heavy
  template_vars: true
  inline_shell: false
  inline_shell_timeout: 10`;

  const sectionRe = /^skills:\s*$/m;
  if (!sectionRe.test(yaml)) {
    return `${yaml.trimEnd()}\n${desired}\n`;
  }

  const lines = yaml.split("\n");
  const start = lines.findIndex(line => /^skills:\s*$/.test(line));
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[A-Za-z0-9_-]+:\s*/.test(lines[i])) {
      end = i;
      break;
    }
  }

  return [...lines.slice(0, start), ...desired.split("\n"), ...lines.slice(end)].join("\n");
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}


function main() {
  const args = parseArgs(process.argv);
  const hermesHome = getHermesHome();

  const globalSkills = path.join(hermesHome, "skills");
  const profileRoot = path.join(hermesHome, "profiles", args.name);
  const profileSkills = path.join(profileRoot, "skills");
  const heavyDir = path.join(profileRoot, "skills-heavy");
  const disabledDir = path.join(profileRoot, "skills-disabled");
  const customDir = path.join(profileRoot, "skills-custom");

  console.log(`\n🪽 Hermes Talaria`);
  console.log(`Profile: ${args.name}`);
  console.log(`Hermes home: ${hermesHome}`);
  console.log(args.dryRun ? "Mode: dry-run\n" : "");

  if (!exists(globalSkills)) {
    die(`Global skills folder not found: ${globalSkills}`);
  }

  if (exists(profileRoot) && !args.force) {
    die(`Profile folder already exists: ${profileRoot}\nUse --force if you want to operate on it.`);
  }

  if (args.createProfile) {
    info(`Creating Hermes profile "${args.name}"`);
    run(`hermes profile create ${shellQuote(args.name)}`, {
      dryRun: args.dryRun,
      optional: true,
    });
  }

  ensureDir(profileRoot, args.dryRun);
  ensureDir(heavyDir, args.dryRun);
  ensureDir(disabledDir, args.dryRun);
  ensureDir(customDir, args.dryRun);

  if (!exists(profileSkills)) {
    info("Copying global skills into profile-local skills folder");
    copyDir(globalSkills, profileSkills, args.dryRun);
  } else {
    info("Profile skills folder already exists; not copying global skills again");
  }

  info("Moving known low-value skills into profile-local skills-disabled");
  const movedDisabled = keepOnlyCoreRelative(profileSkills, heavyDir, disabledDir, args.dryRun);

  info("Moving all non-core top-level skill categories into profile-local skills-heavy");
  let movedHeavyTopLevel = 0;
  for (const top of listTopLevelDirs(profileSkills)) {
    if (!isCoreTopLevel(top)) {
      const moved = moveTopLevelIfExists(profileSkills, top, heavyDir, args.dryRun);
      if (moved) movedHeavyTopLevel++;
    }
  }

  info("Cleaning description-only placeholder folders from active profile skills");
  const removedPlaceholders = removeDescriptionOnlyDirs(profileSkills, args.dryRun);

  // Remove empty core parent dirs if they became empty, but keep if they contain DESCRIPTION.md or core child.
  removeDirIfEmpty(path.join(profileSkills, "autonomous-ai-agents"), args.dryRun);
  removeDirIfEmpty(path.join(profileSkills, "mcp"), args.dryRun);

  const readme = `# Hermes Talaria profile: ${args.name}

This profile was created/sandalyzed by Hermes Talaria.

## Folders

- skills/ = active lean profile-local skills
- skills-heavy/ = useful but heavy/non-core skills moved out of active loading
- skills-disabled/ = known low-value or rarely used skills moved out of active loading
- skills-custom/ = place custom profile-specific skills here

## Global safety

This tool does not mutate:

~/.hermes/skills

It copies global skills into:

~/.hermes/profiles/${args.name}/skills

Then moves skills only inside this profile folder.

## Active core policy

The lean active profile keeps only:

- autonomous-ai-agents/hermes-agent
- github/*
- mcp/native-mcp
- software-development/*

## Suggested profile config

Make sure this profile config uses:

toolsets: []

agent:
  disabled_toolsets: [hermes-cli]
  reasoning_effort: low

skills:
  external_dirs:
    - ~/.hermes/profiles/${args.name}/skills-custom
    # - ~/.hermes/profiles/${args.name}/skills-heavy

checkpoints:
  enabled: false

memory:
  memory_enabled: false
  user_profile_enabled: false

delegation:
  orchestrator_enabled: false
  max_concurrent_children: 0

curator:
  enabled: false

stt:
  enabled: false

model_catalog:
  enabled: false

## Restore examples

Move one heavy category back:

mv ~/.hermes/profiles/${args.name}/skills-heavy/email ~/.hermes/profiles/${args.name}/skills/

Enable all heavy skills manually:

Add this to profile config:

skills:
  external_dirs:
    - ~/.hermes/profiles/${args.name}/skills-custom
    - ~/.hermes/profiles/${args.name}/skills-heavy
`;

  writeFile(path.join(profileRoot, "TALARIA_README.md"), readme, args.dryRun);

  info("Patching profile config for true light mode");
  const configPatched = patchProfileConfig(profileRoot, args.name, args.dryRun);

  if (args.runModelSetup) {
    info(`Launching Hermes model setup for "${args.name}"`);
    run(`${shellQuote(args.name)} model`, {
      dryRun: args.dryRun,
      optional: true,
    });
  }

  console.log("\n✅ Done");
  console.log(`Moved heavy top-level categories: ${movedHeavyTopLevel}`);
  console.log(`Moved disabled skills: ${movedDisabled}`);
  console.log(`Removed placeholder folders: ${removedPlaceholders}`);
  console.log(`Profile config written: ${configPatched ? "yes" : "no"}`);

  console.log("\nActive core should now be roughly:");
  console.log("  autonomous-ai-agents/hermes-agent");
  console.log("  github/*");
  console.log("  mcp/native-mcp");
  console.log("  software-development/*");

  console.log("\nNext steps:");
  console.log(`  ${args.name}`);
  if (!args.runModelSetup) {
    console.log(`  ${args.name} model`);
  }
  console.log("  hermes config edit");
  console.log("\nRecommended skills config:");
  console.log(`toolsets: []

agent:
  disabled_toolsets: [hermes-cli]
  reasoning_effort: low

skills:
  external_dirs:
    - ~/.hermes/profiles/${args.name}/skills-custom
    # - ~/.hermes/profiles/${args.name}/skills-heavy
  template_vars: true
  inline_shell: false
  inline_shell_timeout: 10
  creation_nudge_interval: 15
`);

  console.log("Recommended config-level light-mode tweaks:");
  console.log(`toolsets: []

agent:
  reasoning_effort: low
  disabled_toolsets: [hermes-cli]

display:
  personality: concise
  show_reasoning: false

checkpoints:
  enabled: false

memory:
  memory_enabled: false
  user_profile_enabled: false

delegation:
  orchestrator_enabled: false
  max_concurrent_children: 0

curator:
  enabled: false

stt:
  enabled: false

model_catalog:
  enabled: false

prompt_caching:
  cache_ttl: 60m

honcho: null
`);
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

main();
