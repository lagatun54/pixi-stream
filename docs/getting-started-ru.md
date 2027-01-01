# Установка и запуск PixiStream

[Справочник команд проекта](commands-ru.md)

## 1. Установите инструменты

Для разработки и AOT-сборки Brick Quest нужны **Bun 1.5 или новее**, `ffmpeg` и `ffprobe`. Для сборки только библиотеки достаточно Bun.

**macOS**

```sh
curl -fsSL https://bun.com/install | bash
```

Этот установщик скачивает готовый Bun. Если Homebrew требует обновить Xcode, Bun можно установить этой командой с текущей версией Xcode. Если FFmpeg ещё не установлен, поставьте его через `brew install ffmpeg` или возьмите готовую сборку. [Установка Bun](https://bun.com/docs/installation) · [Сборки FFmpeg](https://ffmpeg.org/download.html)

**Linux**

Установите FFmpeg из пакетного менеджера своего дистрибутива. Например, на Debian или Ubuntu выполните следующие команды.

```sh
sudo apt install unzip ffmpeg
curl -fsSL https://bun.com/install | bash
```

**Windows**

Выполните в PowerShell.

```powershell
irm https://bun.com/install.ps1 | iex
```

Скачайте сборку FFmpeg для Windows, распакуйте её и добавьте папку `bin` с `ffmpeg.exe` и `ffprobe.exe` в `PATH`. [Сборки Windows на сайте FFmpeg](https://ffmpeg.org/download.html#build-windows)

Откройте новый терминал и проверьте установку.

```sh
bun --version
ffmpeg -version
ffprobe -version
```

В списке `ffmpeg -filters` должен быть фильтр `asdr`. Он нужен для автоматического подбора частоты дискретизации. Для тестов и сборки с MP3 также проверьте наличие `libmp3lame` в выводе `ffmpeg -encoders`. [Установка Bun](https://bun.com/docs/installation) · [Сборки FFmpeg](https://ffmpeg.org/download.html)

## 2. Установите зависимости проекта

Откройте в терминале папку `pixi-stream`, где лежат `package.json` и `bun.lock`.

```sh
bun install --frozen-lockfile
```

## 3. Соберите и запустите AOT-версию

```sh
bun run build:aot
```

На macOS и Linux запустите `./.build/brick-quest`. В Windows PowerShell запустите `.\.build\brick-quest.exe`. Откройте в браузере [http://127.0.0.1:4173](http://127.0.0.1:4173). Чтобы остановить сервер, нажмите **Ctrl+C**.

Исполняемый файл содержит HTTP-сервер, Bun и локальные ресурсы игры. Для запуска на другой машине с той же ОС и архитектурой достаточно скопировать файл. Группы Addressables, настроенные как удалённые, по-прежнему загружаются по URL из настроек сборки. [Компиляция Bun AOT](https://bun.com/docs/compiler/aot) · [Настройка Addressables](addressables.md)

Если все ресурсы должны попасть в бинарник, а в проекте сохранены настройки удалённой загрузки, на macOS или Linux выполните:

```sh
VITE_ADDRESSABLES_URL= VITE_ADDRESSABLES_GROUPS= bun run build:aot
```

Для разработки с локальными ресурсами используйте те же переменные с командой `bun run dev`.

Если порт занят, задайте другой, например `PORT=8080 ./.build/brick-quest` на macOS или Linux. В PowerShell выполните `$env:PORT = '8080'`, затем запустите файл и откройте [http://127.0.0.1:8080](http://127.0.0.1:8080).

## 4. Разрабатывайте и проверяйте локально

```sh
bun run dev
```

Откройте адрес из вывода Vite. После изменения исходников он обновит страницу. Для статической публикации выполните `bun run build` и загрузите содержимое `dist/` на хостинг. Команда `bun run preview` позволяет проверить эту сборку локально. Для запуска всех тестов используйте `bun run test`. [Настройки демо и сборки](brick-quest.md)

## 5. Подключите библиотеку к своему приложению

В корне своего приложения выполните

```sh
npm install pixi-stream "pixi.js@^8.21.0"
```

Импортируйте `PixiStream` из `pixi-stream`. Для Codex скопируйте [инструкцию](../skills/pixi-stream/SKILL.md) из `node_modules/pixi-stream/SKILL.md` в `.agents/skills/pixi-stream/SKILL.md` своего проекта и перезапустите агент. Можно также указать путь к инструкции в AGENTS.md.

### Локальная установка

В корне PixiStream соберите архив.

```sh
bun run pack:library
```

Скопируйте `.build/library/pixi-stream-asset-loader-0.1.0.tgz` в корень своего приложения. Затем выполните там следующую команду.

```sh
bun add ./pixi-stream-asset-loader-0.1.0.tgz "pixi.js@^8.21.0"
```

Импортируйте `PixiStream` из `@pixi-stream/asset-loader`. Храните архив по тому же относительному пути, чтобы повторная установка по `bun.lock` находила его. [Пример приложения на PixiJS и Vite](../packages/asset-loader/GETTING_STARTED.md)
