#!/usr/bin/env node

const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');

const projectRoot = __dirname;
const outDir = path.join(projectRoot, 'out');
const tempDir = path.join(projectRoot, 'obj', 'PowerAppsToolsTemp_axz', 'out');

function copyOutputs(callback) {
  if (fs.existsSync(outDir)) {
    exec(`xcopy "${outDir}" "${tempDir}" /E /I /Y`, (error) => {
      if (error) {
        console.error('Error copying outputs:', error.message);
      } else {
        console.log('Outputs copied successfully');
      }
      callback();
    });
  } else {
    callback();
  }
}

// Listen for the clean script finish
process.on('message', (msg) => {
  if (msg.type === 'clean-done') {
    copyOutputs(() => {
      process.send({ type: 'copy-done' });
    });
  }
});
