const { app, BrowserWindow, ipcMain } = require('electron');
const { SerialPort } = require('serialport');
const fs = require('fs');
const path = require('path');

let mainWindow;
let currentPort = null; // 当前打开的串口连接

// 配置文件路径
const configPath = path.join(app.getPath('userData'), 'config.json');

// 默认配置
const defaultConfig = {
  serial: {
    baudrate: '921600',
    databits: '8',
    stopbits: '1',
    parity: 'none'
  },
  send: {
    sendMode: 'enter',
    lineEnding: 'LF',
    charDelay: '0',
    format: 'text',
    autoClear: false
  },
  recv: {
    format: 'text',
    timestampInterval: 100,
    showTimestamp: true,
    autoWrap: true
  }
};

async function createWindow() {
  // 尝试加载保存的窗口配置
  let windowConfig = { width: 800, height: 600 };
  try {
    const config = await loadConfig();
    if (config && config.ui && config.ui.windowSize) {
      windowConfig = {
        width: config.ui.windowSize.width || 800,
        height: config.ui.windowSize.height || 600
      };
    }
  } catch (error) {
    console.log('加载窗口配置失败，使用默认值:', error);
  }

  mainWindow = new BrowserWindow({
    width: windowConfig.width,
    height: windowConfig.height,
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
  console.log('配置文件路径:', configPath);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.on('ready', async () => {
  await createWindow();
});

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

// 串口连接API
ipcMain.handle('connect-serial-port', async (event, portPath, settings) => {
  try {
    console.log('连接串口参数:', portPath, settings);
    
    // 如果已有连接，先断开
    if (currentPort && currentPort.isOpen) {
      currentPort.close();
      currentPort = null;
    }

    // 解析停止位设置
    let stopBitsValue = 1;
    if (settings.stopbits) {
      const stopbitsStr = settings.stopbits.toString();
      switch (stopbitsStr) {
        case '1':
          stopBitsValue = 1;
          break;
        case '1.5':
          // 某些SerialPort版本不支持1.5，使用1代替
          console.warn('SerialPort可能不支持1.5停止位，使用1停止位代替');
          stopBitsValue = 1;
          break;
        case '2':
          stopBitsValue = 2;
          break;
        default:
          console.error('无效的停止位设置:', settings.stopbits);
          stopBitsValue = 1;
          break;
      }
    }
    console.log('停止位值:', settings.stopbits, '->', stopBitsValue, typeof stopBitsValue);

    // 准备SerialPort配置
    const serialPortConfig = {
      path: portPath,
      baudRate: parseInt(settings.baudrate) || 921600,
      dataBits: parseInt(settings.databits) || 8,
      stopBits: stopBitsValue,
      parity: settings.parity || 'none',
      autoOpen: false
    };
    
    console.log('SerialPort配置:', serialPortConfig);
    
    // 创建新的串口连接
    currentPort = new SerialPort(serialPortConfig);

    // 打开串口
    await new Promise((resolve, reject) => {
      currentPort.open((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    // 设置数据接收监听
    currentPort.on('data', (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const dataStr = data.toString();
        mainWindow.webContents.send('serial-data-received', dataStr);
      }
    });

    // 设置错误监听
    currentPort.on('error', (error) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('serial-connection-error', error.message);
      }
    });

    // 设置关闭监听
    currentPort.on('close', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('serial-connection-closed');
      }
      currentPort = null;
    });

    return { success: true, message: '串口连接成功' };
  } catch (error) {
    console.error('串口连接错误:', error);
    currentPort = null;
    return { success: false, error: error.message };
  }
});

// 串口断开API
ipcMain.handle('disconnect-serial-port', async () => {
  try {
    if (currentPort && currentPort.isOpen) {
      await new Promise((resolve, reject) => {
        currentPort.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    }
    currentPort = null;
    return { success: true, message: '串口已断开' };
  } catch (error) {
    console.error('串口断开错误:', error);
    currentPort = null;
    return { success: false, error: error.message };
  }
});

// 串口发送数据API
ipcMain.handle('send-serial-data', async (event, data, settings) => {
  try {
    if (!currentPort || !currentPort.isOpen) {
      return { success: false, error: '串口未连接' };
    }

    let sendData = data;
    
    // 处理格式转换
    if (settings.format === 'hex') {
      // 十六进制格式：移除空格和非法字符，只保留0-9A-Fa-f
      let hexData = data.replace(/\s+/g, '').replace(/[^0-9A-Fa-f]/g, '');
      
      // 如果过滤后没有有效字符
      if (hexData.length === 0) {
        return { success: false, error: '没有有效的十六进制字符' };
      }
      
      // 如果是奇数个字符，在倒数第二个位置补0
      if (hexData.length % 2 !== 0) {
        if (hexData.length === 1) {
          // 只有一个字符时，在前面补0
          hexData = '0' + hexData;
        } else {
          // 多个字符时，在倒数第二个位置插入0
          const lastChar = hexData.slice(-1);
          const beforeLast = hexData.slice(0, -1);
          hexData = beforeLast + '0' + lastChar;
        }
      }
      
      const buffer = Buffer.alloc(hexData.length / 2);
      for (let i = 0; i < hexData.length; i += 2) {
        const hexByte = hexData.substr(i, 2);
        const byte = parseInt(hexByte, 16);
        buffer[i / 2] = byte;
      }
      sendData = buffer;
    } else {
      // 文本格式：处理换行符
      switch (settings.lineEnding) {
        case 'LF':
          sendData = data + '\n';
          break;
        case 'CR':
          sendData = data + '\r';
          break;
        case 'CRLF':
          sendData = data + '\r\n';
          break;
        case 'NONE':
        default:
          sendData = data;
          break;
      }
      sendData = Buffer.from(sendData, 'utf8');
    }

    // 发送数据
    await new Promise((resolve, reject) => {
      currentPort.write(sendData, (error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });

    // 如果设置了字符延迟，这里可以添加延迟逻辑
    // 目前简化处理，不实现字符间延迟

    return { success: true, message: '数据发送成功', bytesSent: sendData.length };
  } catch (error) {
    console.error('串口发送错误:', error);
    return { success: false, error: error.message };
  }
});

// 读取配置文件
function loadConfig() {
  try {
    if (fs.existsSync(configPath)) {
      const configData = fs.readFileSync(configPath, 'utf8');
      const config = JSON.parse(configData);
      // 合并默认配置，确保所有字段都存在
      return {
        serial: { ...defaultConfig.serial, ...config.serial },
        send: { ...defaultConfig.send, ...config.send },
        recv: { ...defaultConfig.recv, ...config.recv },
        ui: config.ui || {} // 保留UI配置
      };
    }
  } catch (error) {
    console.error('读取配置文件失败:', error);
  }
  return defaultConfig;
}

// 保存配置文件
function saveConfig(config) {
  try {
    // 确保用户数据目录存在
    const userDataPath = app.getPath('userData');
    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true });
    }
    
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
    return true;
  } catch (error) {
    console.error('保存配置文件失败:', error);
    return false;
  }
}

// 获取配置API
ipcMain.handle('get-config', async () => {
  try {
    const config = loadConfig();
    return { success: true, config };
  } catch (error) {
    console.error('获取配置错误:', error);
    return { success: false, error: error.message };
  }
});

// 保存配置API
ipcMain.handle('save-config', async (event, config) => {
  try {
    const success = saveConfig(config);
    if (success) {
      return { success: true, message: '配置保存成功' };
    } else {
      return { success: false, error: '配置保存失败' };
    }
  } catch (error) {
    console.error('保存配置错误:', error);
    return { success: false, error: error.message };
  }
});

// 获取串口连接状态API
ipcMain.handle('get-serial-connection-status', async () => {
  return {
    connected: currentPort && currentPort.isOpen,
    portPath: currentPort ? currentPort.path : null
  };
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
    case 'log': return '日志 - 串口助手';
    case 'config': return '配置 - 串口助手';
    case 'settings': return '设置 - 串口助手';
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
          <title>日志</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-header">
              <div class="panel-title">日志</div>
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

    case 'config':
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
              <button class="clear-btn" onclick="resetConfig()">默认</button>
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
              if (data.type === 'config-update') {
                // 更新配置界面的值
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
                  const configData = {
                    type: 'config-update',
                    baudrate: selects[0]?.value,
                    databits: selects[1]?.value,
                    stopbits: selects[2]?.value,
                    parity: selects[3]?.value,
                    flowControl: selects[4]?.value
                  };
                  ipcRenderer.invoke('update-main-window-data', configData);
                });
              });
            }
            
            // 恢复默认配置函数
            function resetConfig() {
              if (confirm('确定要恢复默认配置吗？')) {
                const selects = document.querySelectorAll('select');
                if (selects[0]) selects[0].value = '921600'; // 波特率
                if (selects[1]) selects[1].value = '8'; // 数据位
                if (selects[2]) selects[2].value = '1'; // 停止位
                if (selects[3]) selects[3].value = 'none'; // 校验位
                if (selects[4]) selects[4].value = 'none'; // 流控制
                
                // 触发change事件，同步到主窗口
                selects.forEach(select => {
                  const event = new Event('change');
                  select.dispatchEvent(event);
                });
              }
            }
            
            // 页面加载完成后初始化
            document.addEventListener('DOMContentLoaded', setupSyncListeners);
          </script>
        </body>
        </html>`;

    case 'settings':
      return `<!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>设置</title>
          ${baseStyles}
        </head>
        <body>
          <div class="panel-container">
            <div class="panel-header">
              <div class="panel-title">设置</div>
              <button class="clear-btn" onclick="resetSettings()">默认</button>
            </div>
            <div class="form-content">
              <h3 style="margin-bottom: 10px; color: #333;">发送设置</h3>
              <div class="form-row">
                <label class="form-label">发送方式:</label>
                <select class="form-control" id="sendModeSelect">
                  <option value="enter" selected>回车发送</option>
                  <option value="ctrl-enter">Ctrl+回车发送</option>
                </select>
              </div>
              <div class="form-row">
                <label class="form-label">发送后清空:</label>
                <input type="checkbox" id="clearAfterSendCheck" checked>
              </div>
              <div class="form-row">
                <label class="form-label">发送格式:</label>
                <select class="form-control" id="sendFormatSelect">
                  <option value="text">文本</option>
                  <option value="hex">十六进制</option>
                </select>
              </div>
              
              <h3 style="margin: 20px 0 10px 0; color: #333;">接收设置</h3>
              <div class="form-row">
                <label class="form-label">接收格式:</label>
                <select class="form-control" id="receiveFormatSelect">
                  <option value="text">文本</option>
                  <option value="hex">十六进制</option>
                </select>
              </div>
              <div class="form-row">
                <label class="form-label">时间戳间隔(μs):</label>
                <input type="number" class="form-control" id="timestampIntervalInput" min="1" max="4294967295" value="100">
              </div>
              <div class="form-row">
                <label class="form-label">显示时间戳:</label>
                <input type="checkbox" id="showTimestampCheck" checked>
              </div>
              <div class="form-row">
                <label class="form-label">自动换行:</label>
                <input type="checkbox" id="autoWrapCheck" checked>
              </div>
            </div>
          </div>
          <script>
            const { ipcRenderer } = require('electron');
            
            // 监听数据同步
            ipcRenderer.on('data-sync', (event, data) => {
              if (data.type === 'settings-update') {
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
                  type: 'settings-update',
                  lineEnding: selects[0]?.value,
                  charDelay: selects[1]?.value,
                  format: selects[2]?.value,
                  autoClear: checkbox?.checked
                };
                ipcRenderer.invoke('update-main-window-data', sendSettingsData);
              }
            }
            
            // 恢复默认设置函数
            function resetSettings() {
              if (confirm('确定要恢复默认设置吗？')) {
                const selects = document.querySelectorAll('select');
                const checkbox = document.querySelector('input[type="checkbox"]');
                
                if (selects[0]) selects[0].value = 'LF'; // 换行
                if (selects[1]) selects[1].value = '0'; // 字符延迟
                if (selects[2]) selects[2].value = 'text'; // 格式
                if (checkbox) checkbox.checked = false; // 发送后清空
                
                // 触发change事件，同步到主窗口
                selects.forEach(select => {
                  const event = new Event('change');
                  select.dispatchEvent(event);
                });
                if (checkbox) {
                  const event = new Event('change');
                  checkbox.dispatchEvent(event);
                }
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