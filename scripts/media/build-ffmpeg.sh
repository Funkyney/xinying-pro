#!/bin/sh
# Called by build.mjs with a verified source tree, isolated build directory and
# literal arguments. No eval, package-manager installation or permanent PATH edit.
set -eu
source_dir=$1
build_dir=$2
target_os=$3
target_arch=$4
jobs=$5
shift 5
# Compile the explicitly pinned zlib from its own per-architecture source copy.
# Do not use/install a system zlib, package manager, DLL or global include path.
cd "$build_dir/zlib-src"
if [ "$target_os" = win32 ]; then
  make -f win32/Makefile.gcc -j "$jobs" libz.a
elif [ "$target_os" = darwin ]; then
  case "$target_arch" in x64) cpu=x86_64 ;; arm64) cpu=arm64 ;; *) exit 2 ;; esac
  CC=clang CFLAGS="-O2 -arch $cpu -mmacosx-version-min=12.0" ./configure --static
  make -j "$jobs" libz.a
else
  ./configure --static
  make -j "$jobs" libz.a
fi
mkdir -p ../zlib-stage/include ../zlib-stage/lib
cp zlib.h zconf.h ../zlib-stage/include/
cp libz.a ../zlib-stage/lib/
cd "$build_dir"
if [ "$target_os" = darwin ]; then
  case "$target_arch" in x64) cpu=x86_64 ;; arm64) cpu=arm64 ;; *) exit 2 ;; esac
  src/configure "$@" --cc=clang --arch="$cpu" --target-os=darwin --enable-cross-compile \
    "--extra-cflags=-arch $cpu -mmacosx-version-min=12.0 -Izlib-stage/include" "--extra-ldflags=-arch $cpu -mmacosx-version-min=12.0 -Lzlib-stage/lib"
elif [ "$target_os" = win32 ]; then
  src/configure "$@" --cc=gcc --arch=x86_64 --target-os=mingw32 "--extra-cflags=-Izlib-stage/include" "--extra-ldflags=-static -Lzlib-stage/lib"
else
  src/configure "$@" --extra-cflags=-Izlib-stage/include --extra-ldflags=-Lzlib-stage/lib
fi
# GNU make on Windows doesn't strip FFmpeg's indented @printf recipe markers.
# Verbose mode avoids that shell incompatibility; output goes to build.log.
make -j "$jobs" V=1
