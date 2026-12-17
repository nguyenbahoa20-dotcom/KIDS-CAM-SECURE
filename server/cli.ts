import { pathToFileURL } from 'node:url';
import { pool } from './db.js';
import { hashPassword } from './auth.js';

export interface CreateUserInput {
  role: 'admin' | 'parent';
  email: string;
  name: string;
  password: string;
  childName?: string;
  classId?: number;
}

export async function createUser(input: CreateUserInput): Promise<number> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!['admin', 'parent'].includes(input.role)) throw new Error('Vai trò phải là admin hoặc parent.');
  if (!email || !name) throw new Error('Email và họ tên là bắt buộc.');
  if (input.password.length < 12) throw new Error('Mật khẩu phải có ít nhất 12 ký tự.');
  if (input.role === 'parent' && (!input.childName?.trim() || !Number.isInteger(input.classId))) {
    throw new Error('Tài khoản parent cần --child và --class với mã lớp hợp lệ.');
  }
  if (input.role === 'admin' && (input.childName !== undefined || input.classId !== undefined)) {
    throw new Error('Tài khoản admin không nhận --child hoặc --class.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const duplicate = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
    if (duplicate.rowCount) throw new Error('Email đã tồn tại.');
    if (input.role === 'parent') {
      const foundClass = await client.query('SELECT 1 FROM classes WHERE id = $1', [input.classId]);
      if (!foundClass.rowCount) throw new Error('Lớp không tồn tại; không thể tạo tài khoản parent.');
    }
    const passwordHash = await hashPassword(input.password);
    const user = await client.query(
      'INSERT INTO users (email, password_hash, role, name) VALUES ($1, $2, $3, $4) RETURNING id',
      [email, passwordHash, input.role, input.name || null],
    );
    const userId = Number(user.rows[0].id);
    if (input.role === 'parent') {
      const child = await client.query('INSERT INTO children (name, class_id) VALUES ($1, $2) RETURNING id', [input.childName!.trim(), input.classId]);
      await client.query('INSERT INTO parent_child (parent_id, child_id) VALUES ($1, $2)', [userId, child.rows[0].id]);
    }
    await client.query('COMMIT');
    return userId;
  } catch (error) {
    await client.query('ROLLBACK');
    if ((error as { code?: string }).code === '23505') throw new Error('Email đã tồn tại.');
    throw error;
  } finally {
    client.release();
  }
}

function parseArgs(args: string[]): Omit<CreateUserInput, 'password'> {
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    if (!key?.startsWith('--') || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error('Tham số không hợp lệ.');
    if (values.has(key)) throw new Error(`Tham số ${key} bị lặp.`);
    values.set(key, args[i + 1]);
  }
  const role = values.get('--role');
  if (role !== 'admin' && role !== 'parent') throw new Error('Cần --role admin|parent.');
  const allowed = role === 'parent' ? ['--role', '--email', '--name', '--child', '--class'] : ['--role', '--email', '--name'];
  for (const key of values.keys()) if (!allowed.includes(key)) throw new Error(`Tham số không được hỗ trợ: ${key}.`);
  const classValue = values.get('--class');
  const classId = classValue === undefined ? undefined : Number(classValue);
  if (classValue !== undefined && (!Number.isSafeInteger(classId) || classId! < 1)) throw new Error('--class phải là mã lớp nguyên dương.');
  return { role, email: values.get('--email') ?? '', name: values.get('--name') ?? '', childName: values.get('--child'), classId };
}

async function main(): Promise<void> {
  const input = parseArgs(process.argv.slice(2));
  const password = process.env.INITIAL_PASSWORD;
  if (!password) throw new Error('Thiếu mật khẩu: đặt biến môi trường INITIAL_PASSWORD (không truyền mật khẩu qua tham số dòng lệnh).');
  await createUser({ ...input, password });
  console.log('Đã tạo tài khoản.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Không thể tạo tài khoản.');
    await pool.end();
    process.exitCode = 1;
  }).finally(() => pool.end());
}
