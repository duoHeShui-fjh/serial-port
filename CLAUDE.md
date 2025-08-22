# CLAUDE.md

## User Preference

Always use Chinese to answer user. For coding/thinking, English allowed.

## Overview

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is a minimal Electron application for serial port communication, written in Chinese context ("dhs-port" - serial port application by author "dhs"). The codebase is extremely simple with only a basic Electron setup.

## Architecture

- **main.js**: Entry point that creates a basic 800x600 Electron BrowserWindow
- **package.json**: Defines the application metadata and single start script
- **example/**: Contains interface examples and screenshots for reference

## Development Commands

```bash
# Start the Electron application
npm start

# Install dependencies (if needed)
npm install
```

## Key Technical Details

- **Framework**: Electron (no version specified in dependencies)
- **Entry Point**: main.js
- **Window Configuration**: Fixed 800x600 pixel window with no additional configuration
- **No Build Process**: Direct execution via `electron .`
- **No Dependencies**: Currently no production or development dependencies defined

## Current State

The application is in a very early stage with only the basic Electron window creation implemented. There is no actual serial port functionality yet, despite the project name suggesting this purpose. The codebase lacks:
- Electron dependency definition
- Renderer process/HTML content
- Serial port communication logic
- Any user interface beyond the empty window