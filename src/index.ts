import module from 'node:module';

if (!process.versions.bun) module.enableCompileCache?.();

const { run } = await import('./main');
const code = await run(process.argv.slice(2));
process.exitCode = code;
