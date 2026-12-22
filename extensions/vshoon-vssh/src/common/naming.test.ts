/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickAvailableName, pickNewFolderName } from './naming';

describe('pickNewFolderName', () => {
  it('같은 이름이 없으면 기본 이름을 그대로 돌려준다', () => {
    assert.strictEqual(pickNewFolderName('새 폴더', ['a', 'b']), '새 폴더');
  });

  it('이미 있으면 Windows 탐색기처럼 (2), (3) 순으로 빈 번호를 고른다', () => {
    assert.strictEqual(pickNewFolderName('새 폴더', ['새 폴더']), '새 폴더 (2)');
    assert.strictEqual(pickNewFolderName('새 폴더', ['새 폴더', '새 폴더 (2)', '새 폴더 (4)']), '새 폴더 (3)');
  });

  it('대소문자를 구분하지 않는 로컬 환경에서는 대소문자만 다른 이름도 충돌로 본다', () => {
    assert.strictEqual(pickNewFolderName('New Folder', ['new folder', 'NEW FOLDER (2)'], true), 'New Folder (3)');
    assert.strictEqual(pickNewFolderName('New Folder', ['new folder'], false), 'New Folder');
  });
});

describe('pickAvailableName', () => {
  it('확장자를 유지하면서 사본 이름을 만든다', () => {
    assert.strictEqual(pickAvailableName('report.txt', new Set(['report.txt'])), 'report 사본.txt');
    assert.strictEqual(pickAvailableName('report.txt', new Set(['report.txt', 'report 사본.txt'])), 'report 사본 2.txt');
  });
});
