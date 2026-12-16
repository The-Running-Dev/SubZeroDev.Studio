@{
    # Product and technology names whose casing must stay consistent across authored documentation.
    Terminology = @(
        @{ Required = 'GitHub'; Variants = @('Github', 'GitHUB', 'Git Hub') }
        @{ Required = 'PowerShell'; Variants = @('Powershell', 'Power Shell') }
        @{ Required = 'JavaScript'; Variants = @('Javascript', 'Java Script') }
        @{ Required = 'TypeScript'; Variants = @('Typescript', 'Type Script') }
        @{ Required = 'Node.js'; Variants = @('NodeJS', 'Nodejs', 'node js') }
        @{ Required = 'npm'; Variants = @('NPM', 'Npm') }
        @{ Required = 'macOS'; Variants = @('MacOS', 'Mac OS', 'macos', 'OSX') }
        @{ Required = 'JSON'; Variants = @('Json') }
        @{ Required = 'YAML'; Variants = @('Yaml', 'yaml file') }
    )

    # Path segments never scanned: generated output, dependencies and vendored files.
    ExcludedSegments = @(
        '.git'
        'artifacts'
        'build'
        'coverage'
        'dist'
        'node_modules'
        'vendor'
    )

    # Studio has no generated documentation files.
    GeneratedFiles = @()

    ExcludedFiles = @()
}
