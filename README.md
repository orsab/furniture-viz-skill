# Furniture Visualizer Skill

`furniture-visualizer` teaches a tool-enabled AI agent to turn furniture sketches, dimensioned PDFs, photos, and briefs into an editable design spec and an interactive, offline 3D preview. It is a skill for your agent, not a model to download or fine-tune. Use a model that can inspect images when your sources include drawings or photos.

**[Try the live 3D demo](https://orsab.github.io/furniture-viz-skill/)** — explore the primary bedroom joinery in your browser. No installation required.

## 1. Download the compiled release

Download [`furniture-visualizer.skill`](https://github.com/orsab/furniture-viz-skill/releases/latest/download/furniture-visualizer.skill) from [GitHub Releases](https://github.com/orsab/furniture-viz-skill/releases/latest). Use the `.skill` file under **Assets**, not the source code archive.

You need **Node.js 22.12+** to run the bundled tools. You do not need to clone the repository, install npm dependencies, or compile the release.

## 2. Install it in your AI assistant

The `.skill` file is a ZIP archive. Run one command block below, replacing `~/Downloads/furniture-visualizer.skill` if you saved it elsewhere. Keep the entire `furniture-visualizer/` directory together; `SKILL.md` alone is not enough.

**[Codex](https://developers.openai.com/codex/skills)**

```sh
mkdir -p "$HOME/.agents/skills"
unzip "$HOME/Downloads/furniture-visualizer.skill" -d "$HOME/.agents/skills"
```

Open your furniture project in Codex and select `furniture-visualizer` from `/skills` or mention `$furniture-visualizer` in your prompt.

**[Claude Code](https://code.claude.com/docs/en/skills)**

```sh
mkdir -p "$HOME/.claude/skills"
unzip "$HOME/Downloads/furniture-visualizer.skill" -d "$HOME/.claude/skills"
```

Open your furniture project in Claude Code and invoke `/furniture-visualizer` or name the skill in your prompt.

**Other assistants:** If your host imports custom skill archives, use the downloaded `.skill` file. Otherwise, extract it into that host’s skill directory. If your host has shell and file access but no skill discovery, give it the extracted `furniture-visualizer/SKILL.md` path and ask it to follow that file. A chat with no file or shell access cannot run the local exporter.

If you prefer a graphical archive tool, rename a copy to `.zip`, extract it, and move the resulting `furniture-visualizer/` folder to the appropriate skills directory above. When upgrading, replace the old folder with the new one rather than merging them.

## 3. Give the agent a project

Put your drawings, photos, and brief in a separate project folder and start the agent there. Example prompt:

> Use the `furniture-visualizer` skill to turn `wardrobe.pdf` and `brief.txt` into an interactive preview. Reconcile dimensions and label estimates in `private/draft.json`. Show me any conflicts and wait for my approval before exporting `deliverables/wardrobe.html`.

For the final export, provide a business name and logo when the agent asks. The HTML opens directly in a modern browser with WebAssembly and WebGL 2 enabled. The GPU renderer, finishes, and controls are embedded in the file; no server or API key is needed.

Choose **Full window** on the preview to hide the inspector and enlarge the model. Hold **Shift** and drag to pan the camera, or **Shift-click** to center the view on the furniture or floor. Choose a camera preset to reframe the whole piece. **Room · HDR** uses an embedded living-room panorama for lighting and reflections. Press **Esc** or choose **Exit full window** to return to editing.

Under **View tools → HDR lighting**, open a local Radiance `.hdr` panorama (2:1, up to 4K), or paste a [Poly Haven HDRI](https://polyhaven.com/hdris) link and select **Download & use**. Save a copy for offline use later. Custom HDRs apply until you reload or reset the viewer; the built-in living room needs no connection.

The **Time of day** slider starts at **11:00**. It changes the sun angle, shadow direction and daylight brightness independently of the furniture lights. The cycle illustrates a 06:00 sunrise and 18:00 sunset; it is not a location-specific sun study.

Zoom in to inspect the 1K–2K finish textures. Under **Person**, enable **Show reference person** to adjust the figure’s height, build, pose and colors. Choose **Run** for an automatic walkthrough, or right-click a door, drawer or switch to direct a specific interaction. The figure illustrates scale, not ergonomic fit.

In **Movie**, doors open one at a time at the start and close in reverse order at the end. This applies to every teaser style and custom sequence, without changing the selected duration.

If working with confidential files, check whether your chosen agent sends inputs to a hosted model before granting access.

See [SKILL.md](SKILL.md) for the full review and export workflow.

## Build from source (optional)

With Git, Node.js 22.12+, npm, and `zip` installed:

```sh
git clone https://github.com/orsab/furniture-viz-skill.git
cd furniture-viz-skill
npm ci
npm run pack:skill
```

This produces `dist/furniture-visualizer.skill`. Use it in place of the downloaded archive in step 2.
