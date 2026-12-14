#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  generateStyleImages,
  generateStyledMedia,
  loadReferenceImage,
  loadReferenceVideo,
  pollMediaJob,
  resolveAccount,
  selectStyleImage
} from '../lib/cloud.mjs';

const help = `Generate 4 style images, choose one, and transform your HTML teaser video with Kling 4.0 Edit via the backend.
Usage:
  1) node tools/media.mjs style-images --prompt "<style prompt>" [--style <style>] [--spec <draft.json>] [--ref <img.png> ...] [--aspect 16:9] [--wait] [--out <prefix>]
  2) node tools/media.mjs select-style --job <styleJobId>
  3) node tools/media.mjs video --ref-video <teaser.mp4|webm> (--style-job <styleJobId> | --ref-style <style.png>) [--spec <draft.json>] [--seconds 5] [--prompt "<extra note>"] [--aspect 16:9] [--wait] [--out <file.mp4>]

Other commands:
  node tools/media.mjs image --style <style> [--spec <draft.json>] [--ref <img.png> ...] [--prompt "..."] [--aspect 16:9] [--wait] [--out <file.png>]
  node tools/media.mjs status --job <jobId> [--wait]

Styles match the HTML Movie panel:
  showcase | interior | dayToEvening | turntable | doorCascade | nearMacro | personTour`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForJob(account, job) {
  let current = job;
  for (let i = 0; i < 60 && current.status !== 'completed' && current.status !== 'failed'; i++) {
    await sleep(1500);
    current = (await pollMediaJob(account, current.jobId)).job;
  }
  return current;
}

async function downloadOutput(url, outPath) {
  const dl = await fetch(url);
  if (!dl.ok) throw new Error(`Failed to download output (${dl.status})`);
  const resolved = path.resolve(outPath);
  await writeFile(resolved, Buffer.from(await dl.arrayBuffer()));
  return resolved;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      style: { type: 'string' },
      spec: { type: 'string' },
      ref: { type: 'string', multiple: true },
      'ref-style': { type: 'string', multiple: true },
      'ref-video': { type: 'string' },
      'style-job': { type: 'string' },
      'source-job': { type: 'string' },
      prompt: { type: 'string' },
      aspect: { type: 'string' },
      seconds: { type: 'string' },
      count: { type: 'string' },
      job: { type: 'string' },
      wait: { type: 'boolean' },
      out: { type: 'string' },
      project: { type: 'string' }
    }
  });

  if (values.help || positionals.length === 0) {
    console.log(help);
    return;
  }

  const resolved = await resolveAccount({ cwd: process.cwd(), env: process.env });
  if (!resolved) {
    throw new Error('Skill account not connected. Run: node tools/connect.mjs --login (or --signup / --google)');
  }
  const { account } = resolved;
  const cmd = positionals[0];

  if (cmd === 'status') {
    if (!values.job) throw new Error('--job <jobId> is required for status.');
    let data = await pollMediaJob(account, values.job);
    while (values.wait && data.job.status !== 'completed' && data.job.status !== 'failed') {
      await sleep(1500);
      data = await pollMediaJob(account, values.job);
    }
    console.log(JSON.stringify(data.job, null, 2));
    return;
  }

  if (cmd === 'select-style') {
    if (!values.job) throw new Error('--job <styleJobId> is required for select-style.');
    const res = await selectStyleImage(account, values.job);
    console.log(`Selected style job ${res.job.jobId} (${res.job.variantLabel || res.job.style}) in batch ${res.batchId || 'n/a'}`);
    return;
  }

  if (cmd !== 'style-images' && cmd !== 'image' && cmd !== 'video') {
    throw new Error(`Unknown command "${cmd}". Expected style-images, select-style, video, image, or status.`);
  }

  let projectName = values.project || '';
  if (values.spec) {
    const spec = JSON.parse(await readFile(path.resolve(values.spec), 'utf8'));
    if (!projectName && spec?.name) projectName = spec.name;
  }

  const imagePaths = [...(values['ref-style'] || []), ...(values.ref || [])];
  const refs = [];
  for (const r of imagePaths) {
    refs.push(await loadReferenceImage(r));
  }

  if (cmd === 'style-images') {
    if (!values.prompt && refs.length === 0) {
      throw new Error('Provide --prompt "<style description>" (or --ref <snapshot.png>) for style-images.');
    }
    let res;
    try {
      res = await generateStyleImages(account, {
        style: values.style || 'showcase',
        projectName,
        prompt: values.prompt || '',
        aspectRatio: values.aspect || '16:9',
        count: values.count ? Number(values.count) : 4,
        referenceImages: refs
      });
    } catch (err) {
      if (err.statusCode === 402) {
        throw new Error(`${err.message}\nUpgrade to Pro in your Admin Portal: ${account.apiUrl}/admin`);
      }
      throw err;
    }

    console.log(`Generated batch ${res.batchId} (${res.jobs.length} style images):`);
    let jobs = res.jobs;
    if (values.wait) {
      jobs = await Promise.all(jobs.map(j => waitForJob(account, j)));
    }
    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i];
      console.log(`  [${job.variantIndex || i + 1}] ${job.jobId} · ${job.variantLabel || job.style} · status: ${job.status}`);
      if (job.outputUrl) {
        console.log(`      Output URL: ${job.outputUrl}`);
        if (values.wait && values.out) {
          const parsed = path.parse(values.out);
          const numberedOut = path.join(parsed.dir || '.', `${parsed.name}-${i + 1}${parsed.ext || '.png'}`);
          const saved = await downloadOutput(job.outputUrl, numberedOut);
          console.log(`      Saved to: ${saved}`);
        }
      }
    }
    console.log('Next step: node tools/media.mjs select-style --job <CHOSEN_JOB_ID>');
    return;
  }

  const sourceJobId = values['style-job'] || values['source-job'] || null;
  let referenceVideo = null;
  if (cmd === 'video') {
    if (!values['ref-video']) {
      throw new Error('--ref-video <teaser.mp4|webm> (your HTML-generated teaser video) is required for Kling 4.0 Edit.');
    }
    if (!sourceJobId && refs.length === 0) {
      throw new Error('Provide --style-job <chosenStyleJobId> or --ref-style <style.png> alongside --ref-video.');
    }
    referenceVideo = await loadReferenceVideo(values['ref-video']);
  }

  let res;
  try {
    res = await generateStyledMedia(account, cmd, {
      style: values.style || 'showcase',
      projectName,
      prompt: values.prompt || '',
      aspectRatio: values.aspect || '16:9',
      durationSec: values.seconds ? Number(values.seconds) : 5,
      sourceJobId,
      referenceImages: refs,
      ...(referenceVideo ? { referenceVideo } : {})
    });
  } catch (err) {
    if (err.statusCode === 402) {
      throw new Error(`${err.message}\nUpgrade to Pro in your Admin Portal: ${account.apiUrl}/admin`);
    }
    throw err;
  }

  let job = res.job;
  console.log(`Submitted ${cmd} job ${job.jobId} (style: ${job.style}, model: ${job.modelId}, status: ${job.status})`);

  if (values.wait) {
    job = await waitForJob(account, job);
    if (job.status === 'failed') {
      throw new Error(`Generation failed: ${job.errorMessage || 'unknown error'}`);
    }
    console.log(`Status: ${job.status}`);
    if (job.outputUrl) {
      console.log(`Output URL: ${job.outputUrl}`);
      if (values.out) {
        const saved = await downloadOutput(job.outputUrl, values.out);
        console.log(`Saved output to: ${saved}`);
      }
    }
  }
}

main().catch(err => {
  console.error(`Media: ${err.message}`);
  process.exitCode = 1;
});
