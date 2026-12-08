/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

#define NAPI_VERSION 6
#include <node_api.h>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <imm.h>
#include <cstdint>
#include <cstring>

namespace {

constexpr UINT kWmImeControl = 0x0283;
constexpr WPARAM kImcGetConversionMode = 0x0001;
constexpr WPARAM kImcSetConversionMode = 0x0002;
constexpr WORD kLangKorean = 0x0412;
constexpr UINT kImeTimeoutMs = 250;

bool ReadHwndFromBuffer(napi_env env, napi_value value, HWND* outHwnd) {
	bool isBuffer = false;
	if (napi_is_buffer(env, value, &isBuffer) != napi_ok || !isBuffer) {
		return false;
	}
	void* data = nullptr;
	size_t length = 0;
	if (napi_get_buffer_info(env, value, &data, &length) != napi_ok || !data || length < sizeof(HWND)) {
		return false;
	}
	HWND hwnd = nullptr;
	std::memcpy(&hwnd, data, sizeof(HWND));
	if (!hwnd || !IsWindow(hwnd)) {
		return false;
	}
	*outHwnd = hwnd;
	return true;
}

bool IsKoreanKeyboardLayout(HWND hwnd) {
	DWORD pid = 0;
	DWORD tid = GetWindowThreadProcessId(hwnd, &pid);
	if (tid == 0) {
		return false;
	}
	HKL hkl = GetKeyboardLayout(tid);
	WORD langId = LOWORD(reinterpret_cast<uintptr_t>(hkl));
	return langId == kLangKorean;
}

bool QueryConversionMode(HWND hwnd, DWORD* outMode) {
	HWND imeWnd = ImmGetDefaultIMEWnd(hwnd);
	if (imeWnd) {
		DWORD_PTR result = 0;
		if (SendMessageTimeoutW(imeWnd, kWmImeControl, kImcGetConversionMode, 0, SMTO_ABORTIFHUNG, kImeTimeoutMs, &result) != 0) {
			*outMode = static_cast<DWORD>(result);
			return true;
		}
	}
	HIMC himc = ImmGetContext(hwnd);
	if (!himc) {
		return false;
	}
	DWORD conversion = 0;
	DWORD sentence = 0;
	BOOL ok = ImmGetConversionStatus(himc, &conversion, &sentence);
	ImmReleaseContext(hwnd, himc);
	if (!ok) {
		return false;
	}
	*outMode = conversion;
	return true;
}

bool ApplyConversionMode(HWND hwnd, bool korean) {
	HWND imeWnd = ImmGetDefaultIMEWnd(hwnd);
	if (imeWnd) {
		DWORD_PTR current = 0;
		DWORD_PTR baseBits = 0;
		if (SendMessageTimeoutW(imeWnd, kWmImeControl, kImcGetConversionMode, 0, SMTO_ABORTIFHUNG, kImeTimeoutMs, &current) != 0) {
			baseBits = current & ~static_cast<DWORD_PTR>(IME_CMODE_NATIVE);
		}
		DWORD_PTR next = baseBits | (korean ? static_cast<DWORD_PTR>(IME_CMODE_NATIVE) : 0);
		DWORD_PTR ignored = 0;
		if (SendMessageTimeoutW(imeWnd, kWmImeControl, kImcSetConversionMode, static_cast<LPARAM>(next), SMTO_ABORTIFHUNG, kImeTimeoutMs, &ignored) != 0) {
			return true;
		}
	}
	HIMC himc = ImmGetContext(hwnd);
	if (!himc) {
		return false;
	}
	DWORD conversion = 0;
	DWORD sentence = 0;
	if (!ImmGetConversionStatus(himc, &conversion, &sentence)) {
		conversion = 0;
		sentence = 0;
	}
	DWORD next = (conversion & ~static_cast<DWORD>(IME_CMODE_NATIVE)) | (korean ? static_cast<DWORD>(IME_CMODE_NATIVE) : 0);
	BOOL ok = ImmSetConversionStatus(himc, next, sentence);
	ImmReleaseContext(hwnd, himc);
	return ok != FALSE;
}

napi_value GetImeMode(napi_env env, napi_callback_info info) {
	size_t argc = 1;
	napi_value args[1];
	napi_value undefinedVal;
	napi_get_undefined(env, &undefinedVal);

	if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 1) {
		return undefinedVal;
	}
	HWND hwnd = nullptr;
	if (!ReadHwndFromBuffer(env, args[0], &hwnd) || !IsKoreanKeyboardLayout(hwnd)) {
		return undefinedVal;
	}
	DWORD mode = 0;
	if (!QueryConversionMode(hwnd, &mode)) {
		return undefinedVal;
	}
	const char* label = (mode & IME_CMODE_NATIVE) != 0 ? "korean" : "english";
	napi_value result;
	if (napi_create_string_utf8(env, label, NAPI_AUTO_LENGTH, &result) != napi_ok) {
		return undefinedVal;
	}
	return result;
}

napi_value SetImeMode(napi_env env, napi_callback_info info) {
	size_t argc = 2;
	napi_value args[2];
	napi_value falseVal;
	napi_get_boolean(env, false, &falseVal);

	if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc < 2) {
		return falseVal;
	}
	HWND hwnd = nullptr;
	if (!ReadHwndFromBuffer(env, args[0], &hwnd) || !IsKoreanKeyboardLayout(hwnd)) {
		return falseVal;
	}
	char modeBuf[16] = {};
	size_t modeLen = 0;
	if (napi_get_value_string_utf8(env, args[1], modeBuf, sizeof(modeBuf), &modeLen) != napi_ok) {
		return falseVal;
	}
	bool wantKorean = false;
	if (std::strcmp(modeBuf, "korean") == 0) {
		wantKorean = true;
	} else if (std::strcmp(modeBuf, "english") == 0) {
		wantKorean = false;
	} else {
		return falseVal;
	}

	bool applied = ApplyConversionMode(hwnd, wantKorean);
	napi_value result;
	napi_get_boolean(env, applied, &result);
	return result;
}

napi_value Init(napi_env env, napi_value exports) {
	napi_value getFn;
	napi_value setFn;
	if (napi_create_function(env, "getImeMode", NAPI_AUTO_LENGTH, GetImeMode, nullptr, &getFn) == napi_ok) {
		napi_set_named_property(env, exports, "getImeMode", getFn);
	}
	if (napi_create_function(env, "setImeMode", NAPI_AUTO_LENGTH, SetImeMode, nullptr, &setFn) == napi_ok) {
		napi_set_named_property(env, exports, "setImeMode", setFn);
	}
	return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)

} // namespace
#endif
