void import('./dist/server/index.js').catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
