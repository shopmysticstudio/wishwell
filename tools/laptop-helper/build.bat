@echo off
rem Builds WishwellHelper.exe in the dist folder. Needs Python 3.11 or newer.
python -m pip install --upgrade pip
python -m pip install -r requirements.txt pyinstaller==6.22.3
python -m PyInstaller --noconfirm --onefile --windowed --name WishwellHelper --icon icon.ico --add-data "icon.ico;." wishwell_helper.py
echo.
echo Done: dist\WishwellHelper.exe
