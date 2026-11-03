param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^\d+\.\d+\.\d+$')]
  [string]$Version,

  [Parameter(Mandatory = $true)]
  [ValidateNotNullOrEmpty()]
  [string]$Summary,

  [switch]$SkipChecks,
  [switch]$NoPush,
  [switch]$SyncUat
)

$ErrorActionPreference = 'Stop'

function Run {
  # No param() block on purpose: a declared parameter would capture any flag
  # that abbreviates its name (`git tag -a` bound `-a` to -Arguments).
  $Command = $args[0]
  $Arguments = @($args | Select-Object -Skip 1)

  Write-Host ">> $Command $($Arguments -join ' ')"
  # Success is the exit code. Under 'Stop', Windows PowerShell turns any stderr
  # line from git/npm (e.g. a CRLF warning) into a terminating error.
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $Command @Arguments
  } finally {
    $ErrorActionPreference = $previous
  }
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed: $Command $($Arguments -join ' ')"
  }
}

function Read-Text {
  param([Parameter(Mandatory = $true)][string]$Path)
  return [System.IO.File]::ReadAllText($Path)
}

function Write-Text {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Text
  )
  [System.IO.File]::WriteAllText($Path, $Text, [System.Text.UTF8Encoding]::new($false))
}

$repoRoot = (git rev-parse --show-toplevel).Trim()
if (-not $repoRoot) {
  throw 'Run this script inside the repository.'
}
Set-Location $repoRoot

$branch = (git branch --show-current).Trim()
if ($branch -ne 'main') {
  throw "Release from main only. Current branch: $branch"
}

$status = (git status --porcelain)
if ($status) {
  throw "Working tree must be clean before release. Commit app changes first, then run this script."
}

$tag = "v$Version"
Run git fetch origin --tags
# No output (the normal case: the tag is new) is $null, so test it as a string.
if ("$(git tag --list $tag)".Trim()) {
  throw "Tag $tag already exists."
}

$oldVersion = (node -p "require('./server/package.json').version").Trim()
foreach ($packageDir in @('front-end', 'landing')) {
  $packageVersion = (node -p "require('./$packageDir/package.json').version").Trim()
  if ($packageVersion -ne $oldVersion) {
    throw "Version mismatch: server is $oldVersion but $packageDir is $packageVersion."
  }
}
if ($oldVersion -eq $Version) {
  throw "Version is already $Version. Choose the next semantic version."
}

$changelogPath = Join-Path $repoRoot 'CHANGELOG.md'
$changelog = Read-Text $changelogPath
$newline = if ($changelog.Contains("`r`n")) { "`r`n" } else { "`n" }
$releaseDate = Get-Date -Format 'yyyy-MM-dd'

$unreleasedPattern = '(?s)## \[Unreleased\]\r?\n(?<body>.*?)(?=\r?\n## \[)'
$unreleasedMatch = [regex]::Match($changelog, $unreleasedPattern)
if (-not $unreleasedMatch.Success) {
  throw 'CHANGELOG.md must contain an Unreleased section before the latest release.'
}

$unreleasedBody = $unreleasedMatch.Groups['body'].Value.Trim()
if (-not $unreleasedBody) {
  throw 'CHANGELOG.md Unreleased section is empty. Add release notes before releasing.'
}

$releaseSection = "## [Unreleased]$newline$newline## [$Version] - $releaseDate$newline$newline$unreleasedBody$newline"
$changelog = [regex]::Replace($changelog, $unreleasedPattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $releaseSection }, 1)

$unreleasedLinkPattern = '\[Unreleased\]: https://github\.com/fons-sabalbosajr/embr3-hr-pms/compare/v[^\s]+\.{3}HEAD'
$newUnreleasedLink = "[Unreleased]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/$tag...HEAD"
if (-not [regex]::IsMatch($changelog, $unreleasedLinkPattern)) {
  throw 'CHANGELOG.md must contain the Unreleased compare link.'
}
$changelog = [regex]::Replace($changelog, $unreleasedLinkPattern, $newUnreleasedLink, 1)

$oldLink = "[$oldVersion]:"
$newVersionLink = "[$Version]: https://github.com/fons-sabalbosajr/embr3-hr-pms/compare/v$oldVersion...$tag"
if ($changelog.Contains($oldLink)) {
  $changelog = $changelog.Replace($oldLink, "$newVersionLink$newline$oldLink")
} else {
  throw "CHANGELOG.md does not contain a link for previous version $oldVersion."
}
Write-Text $changelogPath $changelog

foreach ($packageDir in @('server', 'front-end', 'landing')) {
  Push-Location (Join-Path $repoRoot $packageDir)
  try {
    Run npm version $Version --no-git-tag-version
  } finally {
    Pop-Location
  }
}

$readmePath = Join-Path $repoRoot 'README.md'
$readme = Read-Text $readmePath
$readme = [regex]::Replace($readme, '\*\*Version \d+\.\d+\.\d+\*\*', "**Version $Version**", 1)
Write-Text $readmePath $readme

if (-not $SkipChecks) {
  Push-Location (Join-Path $repoRoot 'server')
  try {
    Run npm test
  } finally {
    Pop-Location
  }

  Push-Location (Join-Path $repoRoot 'front-end')
  try {
    Run npm run lint
    Run npm run build
  } finally {
    Pop-Location
  }
}

Run git add CHANGELOG.md README.md server\package.json server\package-lock.json front-end\package.json front-end\package-lock.json landing\package.json landing\package-lock.json
Run git commit -m "release: version $Version"
Run git tag -a $tag -m "Release $Version - $Summary"

if (-not $NoPush) {
  Run git push origin main --follow-tags
}

if ($SyncUat) {
  Run git checkout UAT
  try {
    Run git merge --ff-only main
    if (-not $NoPush) {
      Run git push origin UAT
    }
  } finally {
    Run git checkout main
  }
}

Write-Host ""
Write-Host "Release $tag is ready."
if ($NoPush) {
  Write-Host "Push later with: git push origin main --follow-tags"
} else {
  Write-Host "GitHub Actions Deploy should now build and deploy $tag."
}
