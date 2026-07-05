# LongShot - Full Page Screenshot

A Manifest V3 extension for Chromium-based browsers that captures a full-page scrolling screenshot of the current webpage and downloads it as a PNG.

## Features

- Capture full-page scrolling screenshots from the current tab.
- Optionally hide fixed or sticky elements during capture to reduce repeated headers.
- Download the combined screenshot as a PNG.
- Restore the original scroll position after capture.

## Install locally

1. Open `chrome://extensions` in a Chromium-based browser.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this repository folder.

## Permissions

- `activeTab`: Access the current tab after the user clicks the extension.
- `scripting`: Run capture helper functions in the active page.
- `downloads`: Save the generated PNG.

## Notes

Very large pages may exceed browser canvas or memory limits. In that case, reduce the page size or capture the page in sections.
