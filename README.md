# Turnrail for ChatGPT

English · [简体中文](README.zh-CN.md)

<img src="icons/turnrail-128.png" alt="Turnrail" width="64" height="64">

Turnrail adds a slim column of markers beside a ChatGPT conversation. Each marker stands for one question and its reply. Hover to preview a turn, then click to jump to it.

## Install in Chrome

1. On this repository’s GitHub page, choose **Code → Download ZIP** and unzip the archive. You can also clone the repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the folder containing `manifest.json`.
4. Open or refresh a conversation on [chatgpt.com](https://chatgpt.com/).

## Navigate a conversation

- The longer marker shows the turn you’re reading. Hover over another marker to see its preview.
- The rail starts with the turns ChatGPT has already loaded. If earlier turns are available, hover over the rail and click **Load more** to reveal the next batch.
- To navigate with the keyboard, press **Tab** to focus the rail. Use **↑ / ↓** to move by one turn or **Home / End** to reach the first or last marker. Press **Enter** to jump or **Esc** to dismiss the preview.

## Settings

Click the Turnrail icon in Chrome’s toolbar or Extensions menu. Changes apply immediately.

| Setting | Choices | Default |
| --- | --- | --- |
| Navigation position | Top, middle, or bottom on either side | Middle left |
| Turns per load | 1–100 | 5 |
| Preview content | Question and reply, question only, or off | Question and reply |
| Marker spacing | Automatic or comfortable | Automatic |
| Language | English or Simplified Chinese | English |

Turnrail indexes turns by ID. It reads text in your tab only for the marker being previewed, and only the question in **Question only** mode. Turning previews **Off** clears the current preview and stops further text extraction. Chrome stores your preferences locally.
