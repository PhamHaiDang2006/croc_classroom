import { test, expect } from "@playwright/test";

test("lecturer sees a published code, searches assignments and creates a new assignment", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByText("sao-mai-xanh-042", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Tìm bài tập" })
    .fill("không tồn tại");
  await expect(
    page.getByRole("heading", { name: "Không tìm thấy bài" }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Tìm bài tập" }).fill("");
  await page.getByRole("button", { name: "+ Tạo bài tập" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tên bài tập").fill("Bài kiểm tra giao diện");
  await expect(
    dialog.getByRole("button", { name: "Tạo và tải đề lên" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Chọn file đề" }).click();
  await expect(dialog.getByText("Đề bài.pdf · 1 file")).toBeVisible();
  await dialog.getByRole("button", { name: "Chọn thư mục đề" }).click();
  await expect(dialog.getByText(/bai-lam · 3 file/)).toBeVisible();
  await dialog.getByRole("button", { name: "Tạo và tải đề lên" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page
      .getByRole("heading", { name: "Bài kiểm tra giao diện", exact: true })
      .last(),
  ).toBeVisible();
  await expect(page.getByText("Mã giao bài cho cả lớp")).toBeVisible();
});

test("student joins, receives files and sees a receipt only after submission completes", async ({
  page,
}) => {
  await page.goto("/?role=student");
  await page.getByLabel("Mã bài từ giảng viên").fill("sai-ma-bai-123");
  // Fingerprint khóa của giảng viên trong mock IPC.
  await page.getByLabel(/Fingerprint giảng viên/).fill("a".repeat(64));
  await page.getByRole("button", { name: "Tham gia bài" }).click();
  await expect(page.getByRole("alert")).toContainText("Code không đúng");
  await page.getByLabel("Mã bài từ giảng viên").fill("sao-mai-xanh-042");
  await page.getByRole("button", { name: "Tham gia bài" }).click();
  await page.getByRole("button", { name: /Nhận đề bài/ }).click();
  await expect(
    page.getByRole("button", { name: /Mở thư mục bài/ }),
  ).toBeVisible();
  await expect(page.getByText(/Đã truyền .* trung bình/)).toBeVisible();
  await page.getByRole("button", { name: "Chọn thư mục", exact: true }).click();
  await page.getByRole("button", { name: /Cần chú ý/ }).click();
  await expect(page.getByRole('button', { name: 'Mở bài tập' })).toBeVisible();
  await page.getByRole('button', { name: 'Mở bài tập' }).click();
  await page.getByRole("button", { name: "Kiểm tra bài nộp" }).click();
  const review = page.getByRole('dialog', { name: 'Kiểm tra bài nộp' });
  await expect(review).toContainText('src/main.ts');
  await expect(review).toContainText('Đây là lần nộp đầu tiên');
  await review.getByRole('button', { name: 'Quay lại' }).click();
  await expect(page.getByRole('heading', { name: 'Biên nhận mẫu' })).not.toBeVisible();
  await page.getByRole('button', { name: 'Kiểm tra bài nộp' }).click();
  await review.getByRole('button', { name: 'Xác nhận gửi bài' }).click();
  await expect(
    page.getByRole("heading", { name: "Biên nhận mẫu" }),
  ).not.toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Biên nhận mẫu" }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Kiểm tra bài nộp' }).click();
  await expect(review).toContainText('Máy chủ đang giữ phiên bản 1');
  await review.getByRole('button', { name: 'Quay lại' }).click();
  await page.getByRole('button', { name: /Cần chú ý/ }).click();
  await expect(page.getByText('Bạn không có bài nào cần xử lý.')).toBeVisible();
  await page.getByRole('button', { name: 'Cài đặt', exact: true }).click();
  await page.getByLabel('Nhắc trên máy này').check();
  await expect(page.getByLabel('Nhắc trên máy này')).toBeChecked();
});

test("login rejects bad credentials and accepts the documented demo account", async ({
  page,
}) => {
  await page.goto("/?role=login");
  await page.getByLabel("Tên đăng nhập").fill("sai");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("matkhau-sai");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Sai tài khoản");
  await page.getByLabel("Tên đăng nhập").fill("giangvien");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("matkhau-gv-123");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Sổ giao bài" }),
  ).toBeVisible();
});

test("student accounts, settings and deletion confirmation work", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Sinh viên", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: "Trần Thị An" });
  await row.getByRole("button", { name: "Vô hiệu hoá" }).click();
  await expect(row).toContainText("Đã vô hiệu hoá");
  await page.getByRole("button", { name: "Cài đặt", exact: true }).click();
  await page.getByLabel("Bật chia sẻ").uncheck();
  await expect(page.getByLabel("Bật chia sẻ")).not.toBeChecked();
  await page
    .getByRole("button", { name: /Bài tập/ })
    .first()
    .click();
  await page.getByRole("button", { name: "Xoá bài tập", exact: true }).click();
  await page.getByRole("button", { name: "Giữ bài tập" }).click();
  await expect(
    page.getByText("sao-mai-xanh-042", { exact: true }),
  ).toBeVisible();
});

test("desktop and mobile layouts fit the viewport and allow logout", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("/");
  await expect(
    page.getByText("sao-mai-xanh-042", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Đăng nhập lớp học' })).toBeVisible();
});

test('failed transfer never creates a success receipt', async ({ page }) => {
  await page.goto('/?role=student&outcome=failed');
  await page.getByLabel('Mã bài từ giảng viên').fill('sao-mai-xanh-042');
  await page.getByLabel(/Fingerprint giảng viên/).fill('a'.repeat(64));
  await page.getByRole('button', { name: 'Tham gia bài' }).click();
  await page.getByRole('button', { name: 'Chọn thư mục', exact: true }).click();
  await page.getByRole('button', { name: 'Kiểm tra bài nộp' }).click();
  await page.getByRole('button', { name: 'Xác nhận gửi bài' }).click();
  await expect(page.getByText('Truyền file thất bại', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Biên nhận mẫu' })).not.toBeVisible();
  await page.getByRole('button', { name: /Cần chú ý/ }).click();
  await page.getByRole('button', { name: 'Thử nộp lại' }).click();
  await expect(page.getByRole('dialog')).toContainText('src/main.ts');
});

test('native IPC errors are displayed without silently switching to mock data', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { croc: {
      invoke: async (channel: string) => channel === 'session.get'
        ? { ok: true, data: { serverUrl: 'https://example.test', user: { id: 'test-lecturer', role: 'lecturer', fullName: 'Giảng viên kiểm thử', username: 'test' } } }
        : { ok: false, error: { code: 'INTERNAL', message: 'Không kết nối được máy chủ' } },
      on: () => () => {},
    } });
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('Không kết nối được máy chủ');
  await expect(page.getByText('Bản xem thử · dữ liệu mẫu, không truyền file thật')).not.toBeVisible();
});
