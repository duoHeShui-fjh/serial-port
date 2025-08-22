const { app, BrowserWindow, ipcMain } = require('electron');
const { SerialPort } = require('serialport');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    },
    icon: null, // 可以后续添加图标
    title: '串口助手',
    autoHideMenuBar: true // 隐藏默认菜单栏
  });

  // 加载HTML文件
  mainWindow.loadFile('main-app.html');

  // 开发模式下打开开发者工具
  // mainWindow.webContents.openDevTools();

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('ready', createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
  }
});

// 串口扫描API
ipcMain.handle('scan-serial-ports', async () => {
  try {
    // 添加超时机制，避免扫描卡住
    const scanPromise = SerialPort.list();
    const timeoutPromise = new Promise((_, reject) => 
      setTimeout(() => reject(new Error('扫描超时')), 3000)
    );
    
    const allPorts = await Promise.race([scanPromise, timeoutPromise]);
    
    // 严格过滤有效的串口设备
    const validPorts = allPorts.filter(port => {
      const path = port.path.toLowerCase();
      
      // 必须有厂商ID或制造商信息的USB设备才认为是真实设备
      const hasValidInfo = port.vendorId || port.manufacturer || port.serialNumber;
      
      // Linux 设备过滤
      if (process.platform === 'linux') {
        if (path.includes('ttyusb')) {
          return hasValidInfo; // USB串口转换器必须有厂商信息
        }
        if (path.includes('ttyacm')) {
          return hasValidInfo; // Arduino等设备必须有厂商信息
        }
        // 不要传统串口，只要USB设备
        return false;
      }
      
      // macOS 设备过滤
      if (process.platform === 'darwin') {
        if (path.includes('tty.usb') || path.includes('cu.usb') || path.includes('tty.wchusbserial')) {
          return hasValidInfo; // USB设备必须有厂商信息
        }
        return false;
      }
      
      // Windows 设备过滤
      if (process.platform === 'win32') {
        if (path.startsWith('com')) {
          return hasValidInfo; // COM端口必须有厂商信息
        }
        return false;
      }
      
      // 其他平台：只返回有完整厂商信息的设备
      return hasValidInfo;
    });
    
    return validPorts.map(port => ({
      path: port.path,
      manufacturer: port.manufacturer,
      serialNumber: port.serialNumber,
      vendorId: port.vendorId,
      productId: port.productId,
      friendlyName: port.friendlyName || port.path
    }));
  } catch (error) {
    console.error('串口扫描错误:', error);
    return [];
  }
});

// 存储打开的面板窗口
let panelWindows = {};

// 创建新窗口显示面板内容
ipcMain.handle('open-panel-window', async (event, panelType) => {
  try {
    // 如果窗口已存在，激活它
    if (panelWindows[panelType] && !panelWindows[panelType].isDestroyed()) {
      panelWindows[panelType].focus();
      return { success: true, alreadyExists: true };
    }

    const panelWindow = new BrowserWindow({
      width: 400,
      height: 600,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      },
      title: getPanelTitle(panelType),
      autoHideMenuBar: true,
      resizable: true,
      minimizable: true,
      maximizable: true
    });

    // 存储窗口引用
    panelWindows[panelType] = panelWindow;

    // 监听窗口关闭事件
    panelWindow.on('closed', () => {
      // 通知主窗口窗口已关闭
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('panel-window-closed', panelType);
      }
      delete panelWindows[panelType];
    });

    // 根据面板类型加载不同内容
    let htmlContent = generatePanelHTML(panelType);
    
    // 直接加载HTML内容
    panelWindow.loadURL(`data:text/html;charset=UTF-8,${encodeURIComponent(htmlContent)}`);
    
    return { success: true, alreadyExists: false };
  } catch (error) {
    console.error('创建面板窗口错误:', error);
    return { success: false, error: error.message };
  }
});

// 同步数据到面板窗口
ipcMain.handle('sync-data-to-panels', async (event, data) => {
  try {
    Object.keys(panelWindows).forEach(panelType => {
      const window = panelWindows[panelType];
      if (window && !window.isDestroyed()) {
        window.webContents.send('data-sync', data);
      }
    });
    return { success: true };
  } catch (error) {
    console.error('同步数据到面板窗口错误:', error);
    return { success: false, error: error.message };
  }
});

// 从面板窗口接收数据更新
ipcMain.handle('update-main-window-data', async (event, data) => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('panel-data-update', data);
    }
    return { success: true };
  } catch (error) {
    console.error('更新主窗口数据错误:', error);
    return { success: false, error: error.message };
  }
});

// 获取面板标题
function getPanelTitle(panelType) {
  switch (panelType) {
    case 'log': return '连接日志 - 串口助手';
    case 'settings': return '配置 - 串口助手';
    case 'sendSettings': return '发送设置 - 串口助手';
    default: return '面板窗口 - 串口助手';
  }
}

// 生成面板HTML内容
function generatePanelHTML(panelType) {
  const baseStyles = `
    <style>
      body {
        font-family: 'Microsoft YaHei', '微软雅黑', Arial, sans-serif;
        margin: 0;
        padding: 20px;
        background: #f5f5f5;
        height: 100vh;
        box-sizing: border-box;
      }
      .panel-container {
        background: #fff;
        border-radius: 8px;
        padding: 20px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.1);
        height: calc(100vh - 40px);
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
      }
      .panel-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 20px;
        flex-shrink: 0;
      }
      .panel-title {
        font-size: 18px;
        font-weight: 600;
        color: #333;
        border-bottom: 2px solid #2196f3;
        padding-bottom: 10px;
        margin: 0;
        flex: 1;
      }
      .form-row {
        display: flex;
        align-items: center;
        margin-bottom: 15px;
        gap: 10px;
      }
      .form-label {
        min-width: 80px;
        font-weight: 500;
        color: #333;
      }
      .form-control {
        flex: 1;
        padding: 8px 12px;
        border: 1px solid #ddd;
        border-radius: 4px;
        font-size: 14px;
      }
      .log-container {
        background: #fafafa;
        border: 1px solid #ddd;
        border-radius: 4px;
        padding: 15px;
        flex: 1;
        overflow-y: auto;
        font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
        font-size: 12px;
        line-height: 1.4;
        min-height: 0;
      }
      .clear-btn {
        background: #757575;
        color: white;
        border: none;
        padding: 8px 16px;
        border-radius: 4px;
        cursor: pointer;
        font-size: 13px;
        flex-shrink: 0;
        margin-left: 20px;
      }
      .clear-btn:hover {
        background: #616161;
      }
      .form-content {
        flex: 1;
        overflow-y: auto;
        padding: 10px 0;
        min-height: 0;
      }
    </style>
  `;

  switch (panelType) {
    case 'log':
      return `<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>连接日志</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-header">
              <div class="panel-title">连接日志</div>
              <button class="clear-btn" onclick="clearLog()">清除日志</button>
            </div>
            <div class="log-container" id="logContainer">
              日志内容将在这里显示...
            </div>
          </div>
          <script>
            function clearLog() {
              document.getElementById('logContainer').innerHTML = '日志已清除...';
            }
            
            const { ipcRenderer } = require('electron');
            
            // 监听数据同步
            ipcRenderer.on('data-sync', (event, data) => {
              if (data.type === 'log-update') {
                const container = document.getElementById('logContainer');
                container.innerHTML = data.logs;
                container.scrollTop = container.scrollHeight;
              }
            });
          </script>
        </body>
        </html>`;

    case 'settings':
      return `<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>配置</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-header">
              <div class="panel-title">配置</div>
            </div>
            <div class="form-content">
              <div class="form-row">
              <label class="form-label">波特率:</label>
              <select class="form-control">
                <option value="9600">9600</option>
                <option value="19200">19200</option>
                <option value="38400">38400</option>
                <option value="57600">57600</option>
                <option value="115200">115200</option>
                <option value="230400">230400</option>
                <option value="460800">460800</option>
                <option value="921600" selected>921600</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">数据位:</label>
              <select class="form-control">
                <option value="5">5</option>
                <option value="6">6</option>
                <option value="7">7</option>
                <option value="8" selected>8</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">停止位:</label>
              <select class="form-control">
                <option value="1" selected>1</option>
                <option value="1.5">1.5</option>
                <option value="2">2</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">校验位:</label>
              <select class="form-control">
                <option value="none" selected>无</option>
                <option value="even">偶校验</option>
                <option value="odd">奇校验</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">流控制:</label>
              <select class="form-control">
                <option value="none" selected>无</option>
                <option value="xon-xoff">软件流控</option>
                <option value="rts-cts">硬件流控</option>
              </select>
            </div>
            </div>
          </div>
          <script>
            const { ipcRenderer } = require('electron');
            
            // 监听数据同步
            ipcRenderer.on('data-sync', (event, data) => {
              if (data.type === 'settings-update') {
                // 更新设置界面的值
                const selects = document.querySelectorAll('select');
                if (data.baudrate && selects[0]) selects[0].value = data.baudrate;
                if (data.databits && selects[1]) selects[1].value = data.databits;
                if (data.stopbits && selects[2]) selects[2].value = data.stopbits;
                if (data.parity && selects[3]) selects[3].value = data.parity;
                if (data.flowControl && selects[4]) selects[4].value = data.flowControl;
              }
            });
            
            // 监听设置变更并同步到主窗口
            function setupSyncListeners() {
              const selects = document.querySelectorAll('select');
              selects.forEach((select, index) => {
                select.addEventListener('change', () => {
                  const settingsData = {
                    type: 'settings-update',
                    baudrate: selects[0]?.value,
                    databits: selects[1]?.value,
                    stopbits: selects[2]?.value,
                    parity: selects[3]?.value,
                    flowControl: selects[4]?.value
                  };
                  ipcRenderer.invoke('update-main-window-data', settingsData);
                });
              });
            }
            
            // 页面加载完成后初始化
            document.addEventListener('DOMContentLoaded', setupSyncListeners);
          </script>
        </body>
        </html>`;

    case 'sendSettings':
      return `<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>发送设置</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-header">
              <div class="panel-title">发送设置</div>
            </div>
            <div class="form-content">
              <div class="form-row">
              <label class="form-label">换行:</label>
              <select class="form-control">
                <option value="LF">LF</option>
                <option value="CR">CR</option>
                <option value="CRLF">CR+LF</option>
                <option value="NONE">无</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">字符延迟:</label>
              <select class="form-control">
                <option value="0">0 ms</option>
                <option value="10">10 ms</option>
                <option value="50">50 ms</option>
                <option value="100">100 ms</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">格式:</label>
              <select class="form-control">
                <option value="text">文本</option>
                <option value="hex">十六进制</option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">发送后清空:</label>
              <input type="checkbox" checked>
            </div>
            </div>
          </div>
          <script>
            const { ipcRenderer } = require('electron');
            
            // 监听数据同步
            ipcRenderer.on('data-sync', (event, data) => {
              if (data.type === 'send-settings-update') {
                const selects = document.querySelectorAll('select');
                const checkbox = document.querySelector('input[type="checkbox"]');
                if (data.lineEnding && selects[0]) selects[0].value = data.lineEnding;
                if (data.charDelay && selects[1]) selects[1].value = data.charDelay;
                if (data.format && selects[2]) selects[2].value = data.format;
                if (data.autoClear !== undefined && checkbox) checkbox.checked = data.autoClear;
              }
            });
            
            // 监听设置变更并同步到主窗口
            function setupSyncListeners() {
              const selects = document.querySelectorAll('select');
              const checkbox = document.querySelector('input[type="checkbox"]');
              
              selects.forEach(select => {
                select.addEventListener('change', sendUpdate);
              });
              
              if (checkbox) {
                checkbox.addEventListener('change', sendUpdate);
              }
              
              function sendUpdate() {
                const sendSettingsData = {
                  type: 'send-settings-update',
                  lineEnding: selects[0]?.value,
                  charDelay: selects[1]?.value,
                  format: selects[2]?.value,
                  autoClear: checkbox?.checked
                };
                ipcRenderer.invoke('update-main-window-data', sendSettingsData);
              }
            }
            
            // 页面加载完成后初始化
            document.addEventListener('DOMContentLoaded', setupSyncListeners);
          </script>
        </body>
        </html>`;

    default:
      return `<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>面板窗口</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-title">面板内容</div>
            <p>未知的面板类型</p>
          </div>
        </body>
        </html>`;
  }
}