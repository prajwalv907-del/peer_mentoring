const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RESOURCE_CATEGORIES,
  SESSION_CATEGORIES,
  deriveRoleAndValidateAcademic,
  hashPassword,
  verifyPassword,
  validateExternalUrl,
  isVideoUrl,
  normalizeUsn,
  isValidUsn,
  isValidSection,
  sanitizeObject
} = require('../utils/validators');

test('exact 5 resource categories and exact 7 session categories are defined', () => {
  assert.deepEqual(RESOURCE_CATEGORIES, [
    'pyq',
    'notes',
    'lab-records',
    'lab-observations',
    'programming-notes'
  ]);
  assert.deepEqual(SESSION_CATEGORIES, [
    'College-Related Mentoring',
    'Career-Related Mentoring',
    'Scholarship Guidance',
    'Internship Guidance',
    'Placement Guidance',
    'Sports-Related Mentoring',
    'Other Guidance'
  ]);
});

test('deriveRoleAndValidateAcademic strictly validates year <-> semester mapping and role', () => {
  assert.deepEqual(deriveRoleAndValidateAcademic(1, 1), { valid: true, currentYear: 1, semester: 1, role: 'student' });
  assert.deepEqual(deriveRoleAndValidateAcademic(1, 2), { valid: true, currentYear: 1, semester: 2, role: 'student' });
  assert.deepEqual(deriveRoleAndValidateAcademic(2, 3), { valid: true, currentYear: 2, semester: 3, role: 'mentor' });
  assert.deepEqual(deriveRoleAndValidateAcademic(2, 4), { valid: true, currentYear: 2, semester: 4, role: 'mentor' });
  assert.deepEqual(deriveRoleAndValidateAcademic(3, 5), { valid: true, currentYear: 3, semester: 5, role: 'mentor' });
  assert.deepEqual(deriveRoleAndValidateAcademic(3, 6), { valid: true, currentYear: 3, semester: 6, role: 'mentor' });
  assert.deepEqual(deriveRoleAndValidateAcademic(4, 7), { valid: true, currentYear: 4, semester: 7, role: 'mentor' });
  assert.deepEqual(deriveRoleAndValidateAcademic(4, 8), { valid: true, currentYear: 4, semester: 8, role: 'mentor' });

  // Mismatches must fail
  assert.equal(deriveRoleAndValidateAcademic(1, 3).valid, false);
  assert.equal(deriveRoleAndValidateAcademic(2, 1).valid, false);
  assert.equal(deriveRoleAndValidateAcademic(3, 4).valid, false);
  assert.equal(deriveRoleAndValidateAcademic(4, 6).valid, false);
  assert.equal(deriveRoleAndValidateAcademic(5, 8).valid, false);
});

test('bcrypt hashPassword and verifyPassword work securely', async () => {
  const hash1 = await hashPassword('StrongPass@123');
  const hash2 = await hashPassword('StrongPass@123');
  assert.ok(hash1.startsWith('$2'), 'must produce a bcrypt hash');
  assert.notEqual(hash1, hash2);
  assert.equal(await verifyPassword('StrongPass@123', hash1), true);
  assert.equal(await verifyPassword('WrongPass@123', hash1), false);
  assert.equal(await verifyPassword('StrongPass@123', 'not-a-hash'), false);
});

test('validateExternalUrl and isVideoUrl accept valid links and block unsafe protocols', () => {
  assert.equal(validateExternalUrl('https://example.com/notes').valid, true);
  assert.equal(validateExternalUrl('javascript:alert(1)').valid, false);
  assert.equal(validateExternalUrl('not-a-url').valid, false);
  assert.equal(isVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isVideoUrl('https://youtu.be/abc123def'), true);
  assert.equal(isVideoUrl('https://example.com/lecture.mp4'), true);
  assert.equal(isVideoUrl('https://example.com/article.html'), false);
});

test('USN, section, and NoSQL sanitizer work properly', () => {
  assert.equal(normalizeUsn(' 1ms25 cs001 '), '1MS25CS001');
  assert.equal(isValidUsn('1MS25CS001'), true);
  assert.equal(isValidUsn('12'), false);
  assert.equal(isValidSection('A'), true);
  assert.equal(isValidSection('A1'), true);
  assert.equal(isValidSection(''), false);

  const clean = sanitizeObject(JSON.parse('{"name":"Test","$gt":"","nested":{"a.b":1,"ok":2}}'));
  assert.equal('$gt' in clean, false);
  assert.equal('a.b' in clean.nested, false);
  assert.equal(clean.nested.ok, 2);
});
