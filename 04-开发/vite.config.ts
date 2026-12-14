import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createAnalysisMiddleware } from './src/server/analysisApi';
import { createLocalAgentService } from './src/server/localAgents';
import { createEditingPreferencesStore } from './src/server/editingPreferences';
import { extractReferenceFrames, extractSavedReferenceFrames } from './src/server/referenceVideo';
import { createHeygenMiddleware } from './src/server/heygenApi';
import { createHeygenSpeechMiddleware } from './src/server/heygenSpeechApi';
import {
  createRecordingsMiddleware,
  MAX_PROJECT_MEDIA_UPLOAD_BYTES,
  PROJECT_MEDIA_MIME_EXT,
} from './src/server/recordingsApi';
import { createAgentPageRecordingMiddleware } from './src/server/agentPageRecordingApi';
import { createImagesMiddleware, findImageFile, MAX_IMAGE_UPLOAD_BYTES } from './src/server/imagesApi';
import { createTranscriptionMiddleware } from './src/server/transcriptionApi';
import { createExportMiddleware } from './src/server/exportApi';
import { createTemplateDemosMiddleware } from './src/server/templateDemosApi';
import { createCardDemoAssetsMiddleware } from './src/server/cardDemoAssetsApi';
import { createCardMatteMiddleware } from './src/server/cardMatteApi';
import { createTimelineSyncMiddleware } from './src/server/timelineSyncApi';
import { createProjectHistoryMiddleware } from './src/server/projectHistoryApi';
import { createPersonalMediaMiddleware } from './src/server/personalMediaApi';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const readEnvVar = (key: string): string | undefined => {
    const fromProcess = process.env[key]?.trim();
    if (fromProcess) return fromProcess;
    const fromFile = env[key]?.trim();
    return fromFile || undefined;
  };

  const viteRoot = path.dirname(fileURLToPath(import.meta.url));
  const middleware = createAnalysisMiddleware({
    referenceCacheDir:path.resolve(viteRoot,'..','06-项目素材','运行资源','参考分析'),
    localAgents: createLocalAgentService(path.resolve(viteRoot, '..', '06-项目素材', '运行资源', 'Agent会话')),
    editingPreferences: createEditingPreferencesStore(path.resolve(viteRoot,'..','06-项目素材','我的剪辑偏好')),
    getSavedReferenceImage: async (id, signal) => {
      const image = await findImageFile(imagesDir,id);
      if(!image || image.size > MAX_IMAGE_UPLOAD_BYTES) throw new Error('找不到参考图片，请重新上传。');
      const bytes = await readFile(image.filePath,{signal});
      return 'data:'+image.mimeType+';base64,'+bytes.toString('base64');
    },
    getProjectSourceFrames: (id, signal) => {
      const ffmpegPath = readEnvVar('WORKBENCH_FFMPEG_PATH');
      if (!ffmpegPath) throw new Error('缺少项目视频画面读取所需的 FFmpeg 配置。');
      return extractSavedReferenceFrames(id, { ffmpegPath, mediaDir: projectMediaDir, projectSource: true,
        tempDir: path.resolve(viteRoot, '..', '06-项目素材', '运行资源', '项目素材抽帧') }, signal);
    },
    getSavedReferenceFrames: (id, signal, perSecond) => {
      const ffmpegPath=readEnvVar('WORKBENCH_FFMPEG_PATH');
      if(!ffmpegPath) throw new Error('缺少参考视频读取所需的 FFmpeg 配置。');
      return extractSavedReferenceFrames(id,{ffmpegPath,mediaDir:projectMediaDir,perSecond,tempDir:path.resolve(viteRoot,'..','06-项目素材','运行资源','参考片临时')},signal);
    },
    getReferenceFrames: (url, signal, perSecond) => {
      const ffmpegPath = readEnvVar('WORKBENCH_FFMPEG_PATH');
      if (!ffmpegPath) throw new Error('缺少参考视频画面读取所需的 FFmpeg 配置。');
      return extractReferenceFrames(url, { ffmpegPath, perSecond, ytdlpPath: readEnvVar('WORKBENCH_YTDLP_PATH') || 'yt-dlp', tempDir: path.resolve(viteRoot, '..', '06-项目素材', '运行资源', '参考片临时') }, signal);
    },
  });

  const recordingsDir = path.resolve(viteRoot, '..', '06-项目素材', '录屏');
  const recordingsMiddleware = createRecordingsMiddleware({ recordingsDir });
  const agentPageRecordingMiddleware = createAgentPageRecordingMiddleware({
    scriptPath: path.resolve(viteRoot, 'scripts', 'record-agent-page.cjs'),
    tempDir: path.resolve(viteRoot, '..', '06-项目素材', '运行资源', '自动录屏'),
    recordingsDir,
    getTools: () => ({
      playwrightPath: readEnvVar('WORKBENCH_PLAYWRIGHT_PATH'),
      chromePath: readEnvVar('WORKBENCH_CHROME_PATH'),
      ffmpegPath: readEnvVar('WORKBENCH_FFMPEG_PATH'),
    }),
  });
  const projectMediaDir = path.resolve(viteRoot, '..', '06-项目素材', '项目媒体');
  const projectMediaMiddleware = createRecordingsMiddleware({
    recordingsDir: projectMediaDir,
    basePath: '/api/project-media',
    mimeExtensions: PROJECT_MEDIA_MIME_EXT,
    maxBytes: MAX_PROJECT_MEDIA_UPLOAD_BYTES,
  });
  const personalMediaMiddleware = createPersonalMediaMiddleware(path.resolve(viteRoot, '..', '06-项目素材', '个人素材'), projectMediaDir);
  const timelineSyncMiddleware = createTimelineSyncMiddleware();
  const projectHistoryMiddleware = createProjectHistoryMiddleware(
    path.resolve(viteRoot, '..', '06-项目素材', '项目历史'),
  );
  const imagesDir = path.resolve(viteRoot, '..', '06-项目素材', '图片');
  const imagesMiddleware = createImagesMiddleware({ imagesDir });
  const templateDemosDir = path.resolve(viteRoot, '..', '06-项目素材', '示例');
  const templateDemosMiddleware = createTemplateDemosMiddleware({ demosDir: templateDemosDir });
  const cardDemoAssetsMiddleware = createCardDemoAssetsMiddleware({ assetsDir: templateDemosDir });
  const cardMatteMiddleware = createCardMatteMiddleware({
    recordingsDir,
    projectMediaDir,
    modelPath: path.resolve(viteRoot, '..', '06-项目素材', '运行资源', '人物抠像', 'rvm_mobilenetv3_fp32.onnx'),
    scriptPath: path.resolve(viteRoot, 'scripts', 'card-person-matte.py'),
    getFfmpegPath: () => readEnvVar('WORKBENCH_FFMPEG_PATH'),
  });
  const transcribeResourcesDir = path.resolve(viteRoot, '..', '06-项目素材', '运行资源');
  const transcriptionMiddleware = createTranscriptionMiddleware({
    scriptPath: path.resolve(viteRoot, 'scripts', 'transcribe-media.py'),
    defaultModelDir: path.resolve(transcribeResourcesDir, '转写模型'),
    tempRootDir: path.resolve(transcribeResourcesDir, '转写临时'),
    getEnv: () => ({
      WORKBENCH_TRANSCRIBE_PYTHON: readEnvVar('WORKBENCH_TRANSCRIBE_PYTHON'),
      WORKBENCH_TRANSCRIBE_MODEL: readEnvVar('WORKBENCH_TRANSCRIBE_MODEL'),
    }),
  });
  const heygenSpeechMiddleware = createHeygenSpeechMiddleware(()=>readEnvVar('WORKBENCH_HEYGEN_API_KEY'));
  const heygenMiddleware = createHeygenMiddleware({
    getEnv: () => ({
      WORKBENCH_HEYGEN_API_KEY: readEnvVar('WORKBENCH_HEYGEN_API_KEY'),
    }),
  });
  const exportMiddleware = createExportMiddleware({
    exportDir: path.resolve(viteRoot, '..', '06-项目素材', '导出'),
    recordingsDir,
    imagesDir,
    projectRoot: viteRoot,
    getEnv: () => ({
      WORKBENCH_CHROME_PATH: readEnvVar('WORKBENCH_CHROME_PATH'),
      WORKBENCH_PLAYWRIGHT_PATH: readEnvVar('WORKBENCH_PLAYWRIGHT_PATH'),
      WORKBENCH_FFMPEG_PATH: readEnvVar('WORKBENCH_FFMPEG_PATH'),
    }),
  });

  return {
    plugins: [
      react(),
      {
        name: 'analysis-api-middleware',
        configureServer(server) {
          server.middlewares.use(middleware);
          server.middlewares.use(heygenMiddleware);
          server.middlewares.use(heygenSpeechMiddleware);
          server.middlewares.use(recordingsMiddleware);
          server.middlewares.use(agentPageRecordingMiddleware);
          server.middlewares.use(projectMediaMiddleware);
          server.middlewares.use(personalMediaMiddleware);
          server.middlewares.use(projectHistoryMiddleware);
          server.middlewares.use(timelineSyncMiddleware);
          server.middlewares.use(imagesMiddleware);
          server.middlewares.use(transcriptionMiddleware);
          server.middlewares.use(exportMiddleware);
          server.middlewares.use(templateDemosMiddleware);
          server.middlewares.use(cardDemoAssetsMiddleware);
          server.middlewares.use(cardMatteMiddleware);
        },
        configurePreviewServer(server) {
          server.middlewares.use(middleware);
          server.middlewares.use(heygenMiddleware);
          server.middlewares.use(heygenSpeechMiddleware);
          server.middlewares.use(recordingsMiddleware);
          server.middlewares.use(agentPageRecordingMiddleware);
          server.middlewares.use(projectMediaMiddleware);
          server.middlewares.use(personalMediaMiddleware);
          server.middlewares.use(projectHistoryMiddleware);
          server.middlewares.use(timelineSyncMiddleware);
          server.middlewares.use(imagesMiddleware);
          server.middlewares.use(transcriptionMiddleware);
          server.middlewares.use(exportMiddleware);
          server.middlewares.use(templateDemosMiddleware);
          server.middlewares.use(cardDemoAssetsMiddleware);
          server.middlewares.use(cardMatteMiddleware);
        },
      },
    ],
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(viteRoot, 'index.html'),
          exportRender: path.resolve(viteRoot, 'export-render.html'),
        },
      },
    },
    server: {
      host: '127.0.0.1',
    },
    preview: {
      host: '127.0.0.1',
    },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  };
});
