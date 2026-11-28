# A tiny placeholder library for 32-bit phones (armeabi-v7a and x86). MediaPipe has no 32-bit Arm build, and
# Play hides an app from phones whose chip type has no native library in it. With this placeholder those
# phones can install Wishwell; the ranking model doesn't load there, and the app ranks ideas by words.
cmake_minimum_required(VERSION 3.22.1)
project(wishwell_stub C)
add_library(wishwell_stub SHARED stub.c)
target_link_options(wishwell_stub PRIVATE "-Wl,-z,max-page-size=16384")
