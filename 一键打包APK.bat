@echo off
chcp 65001 >nul
title EPUB 编辑器 - 一键打包 APK
cd /d "%~dp0android"

echo ============================================
echo   EPUB 编辑器 - 一键打包 APK
echo ============================================
echo.

REM 所有路径锁定到 D 盘，绝不占用 C 盘
set "JAVA_HOME=D:\Android\jdk-17"
set "ANDROID_HOME=D:\ad"
set "ANDROID_SDK_ROOT=D:\ad"
set "GRADLE_USER_HOME=D:\Android\.gradle"

echo [1/3] 正在同步网页代码并编译，首次运行需下载 Gradle（约 130MB），请耐心等待...
echo.

REM 先回到项目根目录：把 version.json 的版本号同步进 build.gradle
cd /d "%~dp0"
call node build-update.mjs sync
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 版本号同步出错。
    pause
    exit /b 1
)
call npm run build
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 前端构建出错，请把错误截图发给 AI。
    pause
    exit /b 1
)
call npx cap sync android
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 资源同步出错，请把错误截图发给 AI。
    pause
    exit /b 1
)

cd /d "%~dp0android"
call gradlew.bat assembleDebug --no-daemon

if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [失败] 构建出错，请把上面的红色错误文字截图发给 AI。
    pause
    exit /b 1
)

echo.
echo [2/3] 构建成功！正在复制 APK 到项目根目录...
copy /Y "app\build\outputs\apk\debug\app-debug.apk" "..\EPUB编辑器-debug.apk" >nul

REM 生成在线更新清单 publish/update.json 与 publish/EpubEditor.apk
echo [3/3] 正在生成在线更新清单...
cd /d "%~dp0"
call node build-update.mjs publish
if %ERRORLEVEL% NEQ 0 (
    echo [失败] 更新清单生成出错。
    pause
    exit /b 1
)

echo.
echo ============================================
echo   打包完成！
echo   APK 位置：%~dp0EPUB编辑器-debug.apk
echo   更新清单：%~dp0publish\update.json
echo   把这个文件传到手机安装即可。
echo   在线更新需把 publish\ 下两个文件上传到云端。
echo ============================================
echo.
pause
