if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('请安装 Node.js 24 或更新版本，然后再次运行 node start.mjs。')
  process.exitCode = 1
} else {
  await import('./app/serve.mjs')
}
