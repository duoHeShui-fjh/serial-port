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
    const allPorts = await SerialPort.list();
    
    // 调试：打印所有发现的设备
    console.log('所有扫描到的串口设备:');
    allPorts.forEach(port => {
      console.log(`  路径: ${port.path}`);
      console.log(`  制造商: ${port.manufacturer || '未知'}`);
      console.log(`  厂商ID: ${port.vendorId || '无'}`);
      console.log(`  产品ID: ${port.productId || '无'}`);
      console.log('  ---');
    });
    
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
    
    console.log(`过滤结果: ${allPorts.length} 个原始设备 -> ${validPorts.length} 个有效设备`);
    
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