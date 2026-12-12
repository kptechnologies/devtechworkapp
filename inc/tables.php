<?php
/** Database tables (MySQL 5.7+ / MariaDB 10.3+). Safe to run repeatedly. */

/** Bump when table_sql() or column_sql() changes; ensure_schema() then upgrades existing installs. */
const SCHEMA_VERSION = 40;
function table_sql(): array
{
    $t = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    return [
        "CREATE TABLE IF NOT EXISTS users (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            email VARCHAR(190) NOT NULL UNIQUE,
            phone VARCHAR(40) NOT NULL DEFAULT '',
            password_hash VARCHAR(255) NULL,
            role VARCHAR(10) NOT NULL DEFAULT 'staff',
            location VARCHAR(500) NOT NULL DEFAULT '',
            schools TEXT NULL,
            job_title VARCHAR(120) NOT NULL DEFAULT '',
            duties TEXT NULL,
            address VARCHAR(300) NOT NULL DEFAULT '',
            next_of_kin VARCHAR(120) NOT NULL DEFAULT '',
            next_of_kin_phone VARCHAR(40) NOT NULL DEFAULT '',
            bank_name VARCHAR(80) NOT NULL DEFAULT '',
            bank_account VARCHAR(40) NOT NULL DEFAULT '',
            start_date DATE NULL,
            photo_id INT UNSIGNED NULL,
            active TINYINT(1) NOT NULL DEFAULT 1,
            failed_logins INT NOT NULL DEFAULT 0,
            locked_until DATETIME NULL,
            last_login DATETIME NULL,
            created_at DATETIME NOT NULL
        ) $t",
        "CREATE TABLE IF NOT EXISTS reports (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            report_date DATE NOT NULL,
            location VARCHAR(120) NOT NULL DEFAULT '',
            work_type VARCHAR(120) NOT NULL DEFAULT '',
            finished VARCHAR(60) NOT NULL DEFAULT '',
            lesson VARCHAR(10) NOT NULL DEFAULT '',
            classes_taught INT NOT NULL DEFAULT 0,
            laptops_total INT NOT NULL DEFAULT 0,
            laptops_faulty INT NOT NULL DEFAULT 0,
            laptop_resolved VARCHAR(60) NOT NULL DEFAULT '',
            complaint VARCHAR(120) NOT NULL DEFAULT '',
            followup VARCHAR(120) NOT NULL DEFAULT '',
            urgent VARCHAR(60) NOT NULL DEFAULT '',
            installation VARCHAR(10) NOT NULL DEFAULT '',
            issues_closed TINYINT(1) NOT NULL DEFAULT 0,
            data LONGTEXT NOT NULL,
            source VARCHAR(10) NOT NULL DEFAULT 'app',
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            KEY idx_user_date (user_id, report_date),
            KEY idx_date (report_date),
            KEY idx_location (location, report_date)
        ) $t",
        "CREATE TABLE IF NOT EXISTS wallet_txns (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            kind VARCHAR(10) NOT NULL,
            category VARCHAR(80) NOT NULL DEFAULT '',
            amount DECIMAL(12,2) NOT NULL,
            effect DECIMAL(12,2) NOT NULL,
            description TEXT NULL,
            route VARCHAR(190) NOT NULL DEFAULT '',
            txn_date DATE NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'posted',
            review_note TEXT NULL,
            staff_reply TEXT NULL,
            reviewed_by INT UNSIGNED NULL,
            reviewed_at DATETIME NULL,
            request_id INT UNSIGNED NULL,
            report_id INT UNSIGNED NULL,
            created_by INT UNSIGNED NULL,
            source VARCHAR(10) NOT NULL DEFAULT 'app',
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            KEY idx_user (user_id, status),
            KEY idx_date (txn_date),
            KEY idx_kind_status (kind, status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS fund_requests (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            amount DECIMAL(12,2) NOT NULL,
            purpose TEXT NOT NULL,
            needed_by DATE NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'pending',
            admin_note TEXT NULL,
            txn_id INT UNSIGNED NULL,
            decided_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            decided_at DATETIME NULL,
            KEY idx_user (user_id),
            KEY idx_status (status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS attachments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            owner_type VARCHAR(10) NOT NULL,
            owner_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            stored_name VARCHAR(190) NOT NULL,
            thumb_name VARCHAR(190) NULL,
            original_name VARCHAR(190) NOT NULL,
            mime VARCHAR(60) NOT NULL,
            size INT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            KEY idx_owner (owner_type, owner_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS notifications (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            type VARCHAR(30) NOT NULL,
            title VARCHAR(190) NOT NULL,
            body TEXT NULL,
            link VARCHAR(190) NOT NULL DEFAULT '',
            read_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_user_read (user_id, read_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS audit_log (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NULL,
            action VARCHAR(40) NOT NULL,
            entity VARCHAR(30) NOT NULL,
            entity_id INT UNSIGNED NULL,
            details TEXT NULL,
            created_at DATETIME NOT NULL,
            KEY idx_entity (entity, entity_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS jobs (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            title VARCHAR(190) NOT NULL,
            client_type VARCHAR(10) NOT NULL DEFAULT 'school',
            client_name VARCHAR(190) NOT NULL DEFAULT '',
            location VARCHAR(190) NOT NULL DEFAULT '',
            contact_name VARCHAR(120) NOT NULL DEFAULT '',
            contact_phone VARCHAR(40) NOT NULL DEFAULT '',
            description TEXT NULL,
            priority VARCHAR(10) NOT NULL DEFAULT 'normal',
            due_date DATE NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'open',
            created_by INT UNSIGNED NULL,
            source_report_id INT UNSIGNED NULL,
            completion_note TEXT NULL,
            completed_by INT UNSIGNED NULL,
            completed_at DATETIME NULL,
            verified_by INT UNSIGNED NULL,
            verified_at DATETIME NULL,
            review_note TEXT NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            KEY idx_status (status),
            KEY idx_due (due_date)
        ) $t",
        "CREATE TABLE IF NOT EXISTS job_assignees (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            job_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            assigned_by INT UNSIGNED NULL,
            assigned_at DATETIME NOT NULL,
            removed_at DATETIME NULL,
            KEY idx_job (job_id),
            KEY idx_user (user_id, removed_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS job_updates (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            job_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NULL,
            kind VARCHAR(12) NOT NULL DEFAULT 'comment',
            report_id INT UNSIGNED NULL,
            body TEXT NULL,
            created_at DATETIME NOT NULL,
            KEY idx_job (job_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS tools (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            category VARCHAR(80) NOT NULL DEFAULT '',
            serial_no VARCHAR(120) NOT NULL DEFAULT '',
            tag_code VARCHAR(60) NOT NULL DEFAULT '',
            `condition` VARCHAR(10) NOT NULL DEFAULT 'good',
            value DECIMAL(12,2) NOT NULL DEFAULT 0,
            purchase_date DATE NULL,
            notes TEXT NULL,
            holder_id INT UNSIGNED NULL,
            issued_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_holder (holder_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS tool_moves (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            tool_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NULL,
            action VARCHAR(10) NOT NULL,
            `condition` VARCHAR(10) NOT NULL DEFAULT '',
            note TEXT NULL,
            by_user INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_tool (tool_id),
            KEY idx_user (user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS tool_repairs (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            tool_id INT UNSIGNED NOT NULL,
            holder_id INT UNSIGNED NULL,
            issue TEXT NULL,
            reported_by INT UNSIGNED NULL,
            reported_at DATETIME NOT NULL,
            status VARCHAR(12) NOT NULL DEFAULT 'open',
            repairer VARCHAR(120) NOT NULL DEFAULT '',
            repairer_phone VARCHAR(40) NOT NULL DEFAULT '',
            sent_at DATE NULL,
            expected_at DATE NULL,
            returned_at DATE NULL,
            cost DECIMAL(12,2) NOT NULL DEFAULT 0,
            resolution TEXT NULL,
            closed_by INT UNSIGNED NULL,
            updated_at DATETIME NULL,
            KEY idx_tool (tool_id),
            KEY idx_status (status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS attendance (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            work_date DATE NOT NULL,
            in_at DATETIME NOT NULL,
            in_lat DECIMAL(10,7) NULL,
            in_lng DECIMAL(10,7) NULL,
            in_acc INT NULL,
            in_site VARCHAR(120) NOT NULL DEFAULT '',
            in_dist INT NULL,
            out_at DATETIME NULL,
            out_lat DECIMAL(10,7) NULL,
            out_lng DECIMAL(10,7) NULL,
            out_acc INT NULL,
            out_site VARCHAR(120) NOT NULL DEFAULT '',
            out_dist INT NULL,
            note TEXT NULL,
            source VARCHAR(10) NOT NULL DEFAULT 'app',
            edited_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_user_date (user_id, work_date),
            KEY idx_date (work_date)
        ) $t",
        "CREATE TABLE IF NOT EXISTS attendance_jobs (
            attendance_id INT UNSIGNED NOT NULL,
            job_id INT UNSIGNED NOT NULL,
            PRIMARY KEY (attendance_id, job_id),
            KEY idx_job (job_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS clients (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(190) NOT NULL UNIQUE,
            type VARCHAR(10) NOT NULL DEFAULT 'school',
            address VARCHAR(300) NOT NULL DEFAULT '',
            area VARCHAR(120) NOT NULL DEFAULT '',
            contact_name VARCHAR(120) NOT NULL DEFAULT '',
            contact_phone VARCHAR(40) NOT NULL DEFAULT '',
            contact_email VARCHAR(190) NOT NULL DEFAULT '',
            lat DECIMAL(10,7) NULL,
            lng DECIMAL(10,7) NULL,
            notes TEXT NULL,
            active TINYINT(1) NOT NULL DEFAULT 1,
            created_at DATETIME NOT NULL
        ) $t",
        "CREATE TABLE IF NOT EXISTS pay_marks (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            work_date DATE NOT NULL,
            kind VARCHAR(30) NOT NULL,
            note VARCHAR(500) NOT NULL DEFAULT '',
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            UNIQUE KEY uq_mark (user_id, work_date, kind),
            KEY idx_date (work_date)
        ) $t",
        "CREATE TABLE IF NOT EXISTS pay_adjustments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            month CHAR(7) NOT NULL,
            label VARCHAR(120) NOT NULL,
            amount DECIMAL(12,2) NOT NULL,
            note VARCHAR(500) NOT NULL DEFAULT '',
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_month_user (month, user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS pay_locks (
            month CHAR(7) NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            data MEDIUMTEXT NOT NULL,
            locked_by INT UNSIGNED NULL,
            locked_at DATETIME NOT NULL,
            PRIMARY KEY (month, user_id)
        ) $t",
        // v22: salary advances, taken off the pay of the month they're given in
        "CREATE TABLE IF NOT EXISTS pay_advances (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            month CHAR(7) NOT NULL,
            amount DECIMAL(12,2) NOT NULL,
            given_on DATE NOT NULL,
            note VARCHAR(500) NOT NULL DEFAULT '',
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_month_user (month, user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS projects (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(190) NOT NULL,
            category VARCHAR(80) NOT NULL DEFAULT '',
            client_id INT UNSIGNED NULL,
            job_id INT UNSIGNED NULL,
            contract_value DECIMAL(12,2) NOT NULL DEFAULT 0,
            budget DECIMAL(12,2) NOT NULL DEFAULT 0,
            status VARCHAR(10) NOT NULL DEFAULT 'active',
            start_date DATE NULL,
            end_date DATE NULL,
            notes TEXT NULL,
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_status (status),
            KEY idx_client (client_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS company_txns (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            kind VARCHAR(10) NOT NULL,
            amount DECIMAL(12,2) NOT NULL,
            effect DECIMAL(12,2) NOT NULL,
            category VARCHAR(80) NOT NULL DEFAULT '',
            project_id INT UNSIGNED NULL,
            job_id INT UNSIGNED NULL,
            contractor_id INT UNSIGNED NULL,
            payee VARCHAR(190) NOT NULL DEFAULT '',
            method VARCHAR(20) NOT NULL DEFAULT '',
            description TEXT NULL,
            txn_date DATE NOT NULL,
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            voided_at DATETIME NULL,
            voided_by INT UNSIGNED NULL,
            void_reason VARCHAR(500) NOT NULL DEFAULT '',
            KEY idx_date (txn_date),
            KEY idx_project (project_id),
            KEY idx_contractor (contractor_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS contractors (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(120) NOT NULL,
            phone VARCHAR(40) NOT NULL DEFAULT '',
            trade VARCHAR(120) NOT NULL DEFAULT '',
            bank_name VARCHAR(80) NOT NULL DEFAULT '',
            bank_account VARCHAR(40) NOT NULL DEFAULT '',
            rate_note VARCHAR(190) NOT NULL DEFAULT '',
            notes TEXT NULL,
            active TINYINT(1) NOT NULL DEFAULT 1,
            created_at DATETIME NOT NULL
        ) $t",
        "CREATE TABLE IF NOT EXISTS staff_queries (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NULL,
            contractor_id INT UNSIGNED NULL,
            subject VARCHAR(190) NOT NULL,
            details TEXT NULL,
            category VARCHAR(30) NOT NULL DEFAULT 'other',
            job_id INT UNSIGNED NULL,
            query_date DATE NOT NULL,
            reply_by DATE NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            reply TEXT NULL,
            replied_at DATETIME NULL,
            replied_by INT UNSIGNED NULL,
            outcome_note TEXT NULL,
            fine DECIMAL(12,2) NOT NULL DEFAULT 0,
            pay_adjustment_id INT UNSIGNED NULL,
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            closed_at DATETIME NULL,
            closed_by INT UNSIGNED NULL,
            KEY idx_user (user_id, status),
            KEY idx_contractor (contractor_id),
            KEY idx_status (status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS settings (
            k VARCHAR(60) PRIMARY KEY,
            v MEDIUMTEXT NOT NULL
        ) $t",
        // v8: lesson delivery evidence. A plan is one topic/project prepared once; each class taught is a session.
        "CREATE TABLE IF NOT EXISTS lesson_plans (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            client_id INT UNSIGNED NULL,
            school VARCHAR(190) NOT NULL DEFAULT '',
            subject VARCHAR(120) NOT NULL DEFAULT '',
            topic VARCHAR(190) NOT NULL,
            project_title VARCHAR(190) NOT NULL DEFAULT '',
            objectives TEXT NULL,
            activities TEXT NULL,
            materials TEXT NULL,
            planned_date DATE NULL,
            planned_time CHAR(5) NOT NULL DEFAULT '',
            status VARCHAR(10) NOT NULL DEFAULT 'submitted',
            submitted_at DATETIME NOT NULL,
            review_note VARCHAR(2000) NOT NULL DEFAULT '',
            reviewed_by INT UNSIGNED NULL,
            reviewed_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            KEY idx_user (user_id, planned_date),
            KEY idx_status (status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS lesson_sessions (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            plan_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            client_id INT UNSIGNED NULL,
            school VARCHAR(190) NOT NULL DEFAULT '',
            class_name VARCHAR(120) NOT NULL,
            session_date DATE NOT NULL,
            attendance_id INT UNSIGNED NULL,
            students_total INT NULL,
            students_present INT NULL,
            students_completed INT NULL,
            outcome VARCHAR(20) NOT NULL DEFAULT '',
            achieved TEXT NULL,
            challenges TEXT NULL,
            support_needed TEXT NULL,
            flags VARCHAR(120) NOT NULL DEFAULT '',
            status VARCHAR(10) NOT NULL DEFAULT 'submitted',
            cancel_reason VARCHAR(500) NOT NULL DEFAULT '',
            review_note VARCHAR(2000) NOT NULL DEFAULT '',
            reviewed_by INT UNSIGNED NULL,
            reviewed_at DATETIME NULL,
            delivered_at DATETIME NOT NULL,
            created_at DATETIME NOT NULL,
            KEY idx_plan (plan_id),
            KEY idx_user_date (user_id, session_date),
            KEY idx_date (session_date),
            KEY idx_status (status)
        ) $t",
        // v9: lessons posted by admin, the pupils' scheme of work, and staff training
        "CREATE TABLE IF NOT EXISTS lesson_assignments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            created_by INT UNSIGNED NOT NULL,
            target VARCHAR(10) NOT NULL DEFAULT 'staff',
            school VARCHAR(190) NOT NULL DEFAULT '',
            subject VARCHAR(120) NOT NULL DEFAULT '',
            topic VARCHAR(190) NOT NULL,
            project_title VARCHAR(190) NOT NULL DEFAULT '',
            objectives TEXT NULL,
            activities TEXT NULL,
            materials TEXT NULL,
            class_level VARCHAR(60) NOT NULL DEFAULT '',
            planned_date DATE NULL,
            planned_time CHAR(5) NOT NULL DEFAULT '',
            note VARCHAR(2000) NOT NULL DEFAULT '',
            scheme_item_id INT UNSIGNED NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            created_at DATETIME NOT NULL,
            KEY idx_status (status, created_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS lesson_schemes (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            school VARCHAR(190) NOT NULL,
            client_id INT UNSIGNED NULL,
            subject VARCHAR(120) NOT NULL DEFAULT '',
            class_level VARCHAR(60) NOT NULL DEFAULT '',
            term VARCHAR(120) NOT NULL DEFAULT '',
            start_date DATE NOT NULL,
            created_by INT UNSIGNED NOT NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            KEY idx_school (school)
        ) $t",
        "CREATE TABLE IF NOT EXISTS lesson_scheme_items (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            scheme_id INT UNSIGNED NOT NULL,
            week_no INT NOT NULL DEFAULT 1,
            topic VARCHAR(190) NOT NULL,
            project_title VARCHAR(190) NOT NULL DEFAULT '',
            objectives TEXT NULL,
            sort INT NOT NULL DEFAULT 0,
            KEY idx_scheme (scheme_id, sort)
        ) $t",
        "CREATE TABLE IF NOT EXISTS trainings (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            title VARCHAR(190) NOT NULL,
            description TEXT NULL,
            resources TEXT NULL,
            due_date DATE NULL,
            created_by INT UNSIGNED NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            created_at DATETIME NOT NULL,
            KEY idx_status (status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS training_assignees (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            training_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'todo',
            proof_note TEXT NULL,
            submitted_at DATETIME NULL,
            review_note VARCHAR(2000) NOT NULL DEFAULT '',
            reviewed_by INT UNSIGNED NULL,
            reviewed_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            UNIQUE KEY uq_item_user (training_id, user_id),
            KEY idx_user (user_id, status)
        ) $t",
        // v10: tasks inside a job order, each with its own staff and time frame
        "CREATE TABLE IF NOT EXISTS job_tasks (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            job_id INT UNSIGNED NOT NULL,
            title VARCHAR(190) NOT NULL,
            notes TEXT NULL,
            due_date DATE NULL,
            due_time TIME NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            sort INT NOT NULL DEFAULT 0,
            done_by INT UNSIGNED NULL,
            done_at DATETIME NULL,
            done_note VARCHAR(1000) NOT NULL DEFAULT '',
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_job (job_id),
            KEY idx_due (due_date, status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS job_task_assignees (
            task_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            PRIMARY KEY (task_id, user_id),
            KEY idx_user (user_id)
        ) $t",
        // v12: each school's weekly class timetable: one row per period
        "CREATE TABLE IF NOT EXISTS timetable_slots (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            school VARCHAR(190) NOT NULL,
            client_id INT UNSIGNED NULL,
            day TINYINT NOT NULL,
            start_time TIME NOT NULL,
            end_time TIME NOT NULL,
            class_name VARCHAR(120) NOT NULL,
            subject VARCHAR(120) NOT NULL DEFAULT '',
            teacher_id INT UNSIGNED NULL,
            room VARCHAR(60) NOT NULL DEFAULT '',
            note VARCHAR(500) NOT NULL DEFAULT '',
            active TINYINT(1) NOT NULL DEFAULT 1,
            created_by INT UNSIGNED NULL,
            updated_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            KEY idx_school (school, day),
            KEY idx_teacher (teacher_id, day)
        ) $t",
        // v10: more time asked for a job or task that is due; the staff member can't end the day until an admin decides
        "CREATE TABLE IF NOT EXISTS job_extensions (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            job_id INT UNSIGNED NOT NULL,
            task_id INT UNSIGNED NULL,
            user_id INT UNSIGNED NOT NULL,
            reason VARCHAR(1000) NOT NULL DEFAULT '',
            new_due_date DATE NOT NULL,
            new_due_time TIME NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'pending',
            decided_by INT UNSIGNED NULL,
            decided_at DATETIME NULL,
            decision_note VARCHAR(500) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL,
            KEY idx_job (job_id, status),
            KEY idx_user (user_id, status)
        ) $t",
        // v13: memos, staff notes to management, and sub admin requests to the admin
        "CREATE TABLE IF NOT EXISTS memos (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            sender_id INT UNSIGNED NOT NULL,
            kind VARCHAR(10) NOT NULL DEFAULT 'memo',
            subject VARCHAR(190) NOT NULL,
            body TEXT NOT NULL,
            audience VARCHAR(12) NOT NULL DEFAULT 'management',
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            decided_by INT UNSIGNED NULL,
            decided_at DATETIME NULL,
            decision_note VARCHAR(1000) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL,
            KEY idx_sender (sender_id),
            KEY idx_kind (kind, status)
        ) $t",
        "CREATE TABLE IF NOT EXISTS memo_recipients (
            memo_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            read_at DATETIME NULL,
            PRIMARY KEY (memo_id, user_id),
            KEY idx_user (user_id, read_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS memo_replies (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            memo_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            body TEXT NOT NULL,
            created_at DATETIME NOT NULL,
            KEY idx_memo (memo_id)
        ) $t",
        // v14: general notices pinned on every home page, phone alerts (web push) and Google Tasks links
        "CREATE TABLE IF NOT EXISTS notices (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            sender_id INT UNSIGNED NOT NULL,
            title VARCHAR(190) NOT NULL,
            body TEXT NOT NULL,
            urgent TINYINT(1) NOT NULL DEFAULT 0,
            audience VARCHAR(12) NOT NULL DEFAULT 'all_staff',
            expires_at DATETIME NULL,
            archived_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_live (archived_at, expires_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS notice_reads (
            notice_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            read_at DATETIME NULL,
            ack_at DATETIME NULL,
            PRIMARY KEY (notice_id, user_id),
            KEY idx_user (user_id, ack_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS push_subscriptions (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            endpoint VARCHAR(500) NOT NULL,
            endpoint_hash CHAR(64) NOT NULL,
            p256dh VARCHAR(120) NOT NULL,
            auth VARCHAR(60) NOT NULL,
            user_agent VARCHAR(255) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL,
            last_ok_at DATETIME NULL,
            UNIQUE KEY uq_endpoint (endpoint_hash),
            KEY idx_user (user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS google_links (
            user_id INT UNSIGNED PRIMARY KEY,
            email VARCHAR(190) NOT NULL DEFAULT '',
            refresh_token TEXT NOT NULL,
            access_token TEXT NULL,
            access_expires INT UNSIGNED NOT NULL DEFAULT 0,
            tasklist_id VARCHAR(190) NOT NULL DEFAULT '',
            last_error VARCHAR(300) NOT NULL DEFAULT '',
            linked_at DATETIME NOT NULL
        ) $t",
        // v17: ideas, plans and recommendations posted by staff, voted on and followed through by an owner
        "CREATE TABLE IF NOT EXISTS ideas (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            kind VARCHAR(16) NOT NULL DEFAULT 'idea',
            title VARCHAR(190) NOT NULL,
            body TEXT NULL,
            category VARCHAR(60) NOT NULL DEFAULT '',
            status VARCHAR(12) NOT NULL DEFAULT 'new',
            owner_id INT UNSIGNED NULL,
            due_date DATE NULL,
            decision_note VARCHAR(1000) NOT NULL DEFAULT '',
            decided_by INT UNSIGNED NULL,
            decided_at DATETIME NULL,
            done_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            KEY idx_status (status),
            KEY idx_user (user_id),
            KEY idx_owner (owner_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS idea_votes (
            idea_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            created_at DATETIME NOT NULL,
            PRIMARY KEY (idea_id, user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS idea_comments (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            idea_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            kind VARCHAR(10) NOT NULL DEFAULT 'comment',
            body TEXT NOT NULL,
            created_at DATETIME NOT NULL,
            KEY idx_idea (idea_id)
        ) $t",
        // v18: reminders before a job or task is due, one row per person per offset; offset 0 marks the auto-escalation
        "CREATE TABLE IF NOT EXISTS due_reminders (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            kind VARCHAR(4) NOT NULL,
            item_id INT UNSIGNED NOT NULL,
            job_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            due_at DATETIME NOT NULL,
            offset_min INT NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'sent',
            sent_at DATETIME NULL,
            snooze_until DATETIME NULL,
            acted_at DATETIME NULL,
            action VARCHAR(12) NOT NULL DEFAULT '',
            token CHAR(32) NOT NULL,
            created_at DATETIME NOT NULL,
            UNIQUE KEY uq_item (kind, item_id, user_id, due_at, offset_min),
            KEY idx_user (user_id, status),
            KEY idx_snooze (status, snooze_until)
        ) $t",
        // v19: documents kept for each school (timetable, calendar, scheme of work...); the file is an attachment of type 'schooldoc'
        "CREATE TABLE IF NOT EXISTS school_docs (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            client_id INT UNSIGNED NOT NULL,
            title VARCHAR(190) NOT NULL,
            category VARCHAR(40) NOT NULL DEFAULT 'Other',
            user_id INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_client (client_id)
        ) $t",
        // v21: failed clock-in/out attempts with the reason and the phone's GPS details, so "my phone doesn't work" can be checked
        "CREATE TABLE IF NOT EXISTS location_events (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            kind VARCHAR(20) NOT NULL,
            code VARCHAR(30) NOT NULL DEFAULT '',
            message VARCHAR(500) NOT NULL DEFAULT '',
            acc INT NULL,
            gps_age INT NULL,
            skew INT NULL,
            user_agent VARCHAR(400) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL,
            KEY idx_user_time (user_id, created_at),
            KEY idx_created (created_at)
        ) $t",
        // v23: AI assistant answers (brief, staff review, report summary, job next steps) and the actions it suggested
        "CREATE TABLE IF NOT EXISTS ai_runs (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            kind VARCHAR(20) NOT NULL,
            scope TEXT NULL,
            output MEDIUMTEXT NULL,
            input_tokens INT UNSIGNED NOT NULL DEFAULT 0,
            output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
            created_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            KEY idx_kind (kind, created_at)
        ) $t",
        "CREATE TABLE IF NOT EXISTS ai_suggestions (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            run_id INT UNSIGNED NOT NULL,
            type VARCHAR(12) NOT NULL,
            job_id INT UNSIGNED NULL,
            user_id INT UNSIGNED NULL,
            payload TEXT NOT NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'pending',
            acted_by INT UNSIGNED NULL,
            acted_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_status (status, created_at),
            KEY idx_run (run_id)
        ) $t",
        // v26: "Ask AI" chats, kept in the provider's own message format so the AI sees its earlier look-ups
        "CREATE TABLE IF NOT EXISTS ai_chats (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            provider VARCHAR(10) NOT NULL DEFAULT 'claude',
            model VARCHAR(60) NOT NULL DEFAULT '',
            title VARCHAR(190) NOT NULL DEFAULT '',
            messages MEDIUMTEXT NOT NULL,
            input_tokens INT UNSIGNED NOT NULL DEFAULT 0,
            output_tokens INT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            KEY idx_user (user_id, updated_at)
        ) $t",
        // v25: spreadsheets and documents staff prepare, on a job or on their own. 'builtin' ones are edited in the portal and
        // kept in content (JSON); 'google' ones are Google Sheets/Docs owned by the company Google account. Templates have is_template = 1.
        "CREATE TABLE IF NOT EXISTS work_docs (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            job_id INT UNSIGNED NULL,
            engine VARCHAR(8) NOT NULL DEFAULT 'builtin',
            kind VARCHAR(5) NOT NULL DEFAULT 'sheet',
            title VARCHAR(190) NOT NULL,
            content LONGTEXT NULL,
            gfile_id VARCHAR(100) NULL,
            web_url VARCHAR(500) NULL,
            is_template TINYINT(1) NOT NULL DEFAULT 0,
            version INT UNSIGNED NOT NULL DEFAULT 1,
            created_by INT UNSIGNED NOT NULL,
            updated_by INT UNSIGNED NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            deleted_at DATETIME NULL,
            KEY idx_job (job_id, deleted_at),
            KEY idx_user (created_by, deleted_at),
            KEY idx_template (is_template, deleted_at)
        ) $t",
        // v27: people a spreadsheet/document is shared with, beyond its maker, management and (when access = 'job') its job's staff
        "CREATE TABLE IF NOT EXISTS work_doc_access (
            doc_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            can_edit TINYINT(1) NOT NULL DEFAULT 1,
            added_by INT UNSIGNED NULL,
            added_at DATETIME NOT NULL,
            PRIMARY KEY (doc_id, user_id),
            KEY idx_user (user_id)
        ) $t",
        // v28: automatic deductions for broken rules (missed clock-out, no GPS, skipped sign-off, overdue task, returned job).
        // One row per event; the unique key stops the same event being charged twice.
        "CREATE TABLE IF NOT EXISTS pay_charges (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            work_date DATE NOT NULL,
            month CHAR(7) NOT NULL,
            code VARCHAR(30) NOT NULL,
            ref_type VARCHAR(20) NOT NULL,
            ref_id INT UNSIGNED NOT NULL,
            label VARCHAR(200) NOT NULL,
            reason VARCHAR(500) NOT NULL DEFAULT '',
            amount DECIMAL(12,2) NOT NULL,
            waived_by INT UNSIGNED NULL,
            waived_note VARCHAR(500) NOT NULL DEFAULT '',
            waived_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            UNIQUE KEY uq_event (user_id, code, ref_type, ref_id),
            KEY idx_month_user (month, user_id),
            KEY idx_user_date (user_id, work_date)
        ) $t",
        // v28: each staff member's weekly performance report, kept so they (and the admin) can look back
        "CREATE TABLE IF NOT EXISTS weekly_reports (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            week_start DATE NOT NULL,
            data MEDIUMTEXT NOT NULL,
            score TINYINT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            notified_at DATETIME NULL,
            seen_at DATETIME NULL,
            UNIQUE KEY uq_user_week (user_id, week_start),
            KEY idx_week (week_start)
        ) $t",
        // v29: a staff member's signed acknowledgement of a statement of account; while unsigned the portal is locked for them
        "CREATE TABLE IF NOT EXISTS statement_acks (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            period VARCHAR(20) NOT NULL,
            attachment_id INT UNSIGNED NULL,
            requested_by INT UNSIGNED NULL,
            requested_at DATETIME NOT NULL,
            signed_at DATETIME NULL,
            signed_name VARCHAR(120) NOT NULL DEFAULT '',
            signature MEDIUMTEXT NULL,
            signed_ip VARCHAR(45) NOT NULL DEFAULT '',
            UNIQUE KEY uq_user_period (user_id, period),
            KEY idx_period (period),
            KEY idx_pending (user_id, signed_at)
        ) $t",
        // v31: overtime reports. One row per staff member per day they clocked out after hours. Recorded minutes come from the
        // clock; only verified minutes (set by an admin or manager after reading the report and evidence) are paid.
        // status: open (form shown, not answered) | skipped | submitted | approved | rejected. Evidence files are attachments of type 'overtime'.
        "CREATE TABLE IF NOT EXISTS overtime_claims (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            work_date DATE NOT NULL,
            out_at DATETIME NULL,
            recorded_min INT UNSIGNED NOT NULL DEFAULT 0,
            status VARCHAR(10) NOT NULL DEFAULT 'open',
            tasks TEXT NULL,
            achievements TEXT NULL,
            links TEXT NULL,
            submitted_at DATETIME NULL,
            skipped_at DATETIME NULL,
            recommendation VARCHAR(10) NOT NULL DEFAULT '',
            recommended_by INT UNSIGNED NULL,
            recommend_note VARCHAR(500) NOT NULL DEFAULT '',
            recommended_at DATETIME NULL,
            verified_min INT UNSIGNED NULL,
            rate DECIMAL(12,2) NULL,
            bonus DECIMAL(12,2) NOT NULL DEFAULT 0,
            amount DECIMAL(12,2) NOT NULL DEFAULT 0,
            decided_by INT UNSIGNED NULL,
            decided_at DATETIME NULL,
            decision_note VARCHAR(500) NOT NULL DEFAULT '',
            created_at DATETIME NOT NULL,
            updated_at DATETIME NOT NULL,
            UNIQUE KEY uq_user_day (user_id, work_date),
            KEY idx_status (status, work_date),
            KEY idx_date (work_date)
        ) $t",
        // v34: stock an admin records at a school (a starting count, items delivered or collected, a check, a correction),
        // alongside the counts staff send in the report's Handover step. data holds the same keys as a report's count
        // (laptops_total/ok/faulty, stock rows) plus reason, note and stock_check; short is how many items went down.
        // Photos are attachments of type 'stock'.
        "CREATE TABLE IF NOT EXISTS stock_records (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            client_id INT UNSIGNED NULL,
            school VARCHAR(190) NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            count_date DATE NOT NULL,
            reason VARCHAR(12) NOT NULL DEFAULT 'check',
            data MEDIUMTEXT NOT NULL,
            short SMALLINT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL,
            KEY idx_school (school, count_date)
        ) $t",
        // v35: a staff member taking over a school checks the last count left there (a report's Handover step or an
        // admin's record: count_src 'report' or 'admin', count_id) against what they find on arrival. status is
        // 'confirmed' when it all matches, 'disputed' when it doesn't. data holds what they found in the same keys as a
        // count (laptops_total/ok/faulty, stock rows) plus note and changes ([item, before, now]); short is how many
        // items were fewer. Their own count that day is then checked against what they found. Photos: attachments of type 'takeover'.
        "CREATE TABLE IF NOT EXISTS stock_takeovers (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            client_id INT UNSIGNED NULL,
            school VARCHAR(190) NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            count_src VARCHAR(6) NOT NULL,
            count_id INT UNSIGNED NOT NULL,
            count_by INT UNSIGNED NOT NULL,
            status VARCHAR(10) NOT NULL,
            data MEDIUMTEXT NOT NULL,
            short SMALLINT UNSIGNED NOT NULL DEFAULT 0,
            takeover_date DATE NOT NULL,
            created_at DATETIME NOT NULL,
            updated_at DATETIME NULL,
            UNIQUE KEY uq_user_count (user_id, count_src, count_id),
            KEY idx_count (count_src, count_id),
            KEY idx_school (school, takeover_date),
            KEY idx_count_by (count_by, status)
        ) $t",
        // v36: staff can change what they enter for a set time, 2 hours unless changed in Settings (inc/edit_lock.php).
        // After that they ask an admin here.
        // action 'edit' or 'delete'; status 'pending', 'approved' or 'declined'. An approved edit reopens the record to
        // its owner until open_until; an approved delete removes it there and then. label and link keep what the record
        // was and where it opened, so the request still reads right once the record is gone.
        "CREATE TABLE IF NOT EXISTS edit_requests (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            user_id INT UNSIGNED NOT NULL,
            record_type VARCHAR(16) NOT NULL,
            record_id INT UNSIGNED NOT NULL,
            action VARCHAR(6) NOT NULL DEFAULT 'edit',
            reason VARCHAR(1000) NOT NULL,
            label VARCHAR(255) NOT NULL DEFAULT '',
            link VARCHAR(120) NOT NULL DEFAULT '',
            entered_at DATETIME NULL,
            status VARCHAR(10) NOT NULL DEFAULT 'pending',
            decided_by INT UNSIGNED NULL,
            decided_at DATETIME NULL,
            decision_note VARCHAR(1000) NOT NULL DEFAULT '',
            open_until DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_record (record_type, record_id, user_id, status),
            KEY idx_status (status, created_at),
            KEY idx_user (user_id, created_at)
        ) $t",
        // v37: real-time chat. kind 'direct' (two people; direct_key = "lowId-highId" keeps one chat per pair) or 'group'.
        // Each member's last_read_id counts their unread messages; seen_at and typing_at drive "online" and "typing…".
        // Files on a message are attachments of type 'chatmsg'.
        "CREATE TABLE IF NOT EXISTS chats (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            kind VARCHAR(8) NOT NULL DEFAULT 'direct',
            name VARCHAR(120) NOT NULL DEFAULT '',
            direct_key VARCHAR(30) NULL UNIQUE,
            created_by INT UNSIGNED NOT NULL,
            last_message_id INT UNSIGNED NOT NULL DEFAULT 0,
            created_at DATETIME NOT NULL
        ) $t",
        "CREATE TABLE IF NOT EXISTS chat_members (
            chat_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            last_read_id INT UNSIGNED NOT NULL DEFAULT 0,
            seen_at DATETIME NULL,
            typing_at DATETIME NULL,
            joined_at DATETIME NOT NULL,
            PRIMARY KEY (chat_id, user_id),
            KEY idx_user (user_id)
        ) $t",
        "CREATE TABLE IF NOT EXISTS chat_messages (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            chat_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            body TEXT NOT NULL,
            deleted_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            KEY idx_chat (chat_id, id)
        ) $t",
        // v38: when each member read a group's messages. chat_members.last_read_id only moves forward; each row here is one
        // move, covering the messages after from_id up to upto_id, read at read_at. Message info shows who read what, and when.
        "CREATE TABLE IF NOT EXISTS chat_reads (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            chat_id INT UNSIGNED NOT NULL,
            user_id INT UNSIGNED NOT NULL,
            from_id INT UNSIGNED NOT NULL,
            upto_id INT UNSIGNED NOT NULL,
            read_at DATETIME NOT NULL,
            KEY idx_chat (chat_id, upto_id)
        ) $t",
        // v39: in-app calls in one-to-one chats (inc/api_calls.php). status: ringing, active, then ended, missed, declined
        // or busy. offer/answer are the two browsers' session descriptions; *_seen_at is each side's last check-in.
        "CREATE TABLE IF NOT EXISTS chat_calls (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            chat_id INT UNSIGNED NOT NULL,
            caller_id INT UNSIGNED NOT NULL,
            callee_id INT UNSIGNED NOT NULL,
            video TINYINT(1) NOT NULL DEFAULT 0,
            status VARCHAR(10) NOT NULL DEFAULT 'ringing',
            offer MEDIUMTEXT NULL,
            answer MEDIUMTEXT NULL,
            caller_seen_at DATETIME NULL,
            callee_seen_at DATETIME NULL,
            created_at DATETIME NOT NULL,
            answered_at DATETIME NULL,
            ended_at DATETIME NULL,
            ended_by INT UNSIGNED NULL,
            KEY idx_status (status),
            KEY idx_callee (callee_id, status),
            KEY idx_chat (chat_id, id)
        ) $t",
    ];
}

/** Columns added after the first release: [table, column, definition]. Added by ensure_schema() when missing. */
function column_sql(): array
{
    return [
        ['users', 'job_title', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['users', 'duties', 'TEXT NULL'],
        ['users', 'address', "VARCHAR(300) NOT NULL DEFAULT ''"],
        ['users', 'next_of_kin', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['users', 'next_of_kin_phone', "VARCHAR(40) NOT NULL DEFAULT ''"],
        ['users', 'bank_name', "VARCHAR(80) NOT NULL DEFAULT ''"],
        ['users', 'bank_account', "VARCHAR(40) NOT NULL DEFAULT ''"],
        ['users', 'start_date', 'DATE NULL'],
        ['users', 'photo_id', 'INT UNSIGNED NULL'],
        // v3: priorities, client sign-off, strict attendance
        ['reports', 'priority', "VARCHAR(10) NOT NULL DEFAULT ''"],
        ['jobs', 'client_id', 'INT UNSIGNED NULL'],
        ['jobs', 'signoff_name', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['jobs', 'signoff_phone', "VARCHAR(40) NOT NULL DEFAULT ''"],
        ['jobs', 'signoff_at', 'DATETIME NULL'],
        ['jobs', 'signoff_skipped', "VARCHAR(500) NOT NULL DEFAULT ''"],
        ['attendance', 'in_gps_ts', 'DATETIME NULL'],
        ['attendance', 'out_gps_ts', 'DATETIME NULL'],
        ['attendance', 'in_skew', 'INT NULL'],
        ['attendance', 'out_skew', 'INT NULL'],
        ['attendance', 'in_reason', "VARCHAR(500) NOT NULL DEFAULT ''"],
        ['attendance', 'out_reason', "VARCHAR(500) NOT NULL DEFAULT ''"],
        ['attendance', 'flags', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['attendance', 'out_missed', 'TINYINT(1) NOT NULL DEFAULT 0'],
        // v4: staff can be assigned to several schools
        ['users', 'schools', 'TEXT NULL'],
        // v5: payroll
        ['users', 'salary', 'DECIMAL(12,2) NOT NULL DEFAULT 0'],
        // v7: one clock-in per location visit, with the work done tagged at clock-out
        ['attendance', 'client_id', 'INT UNSIGNED NULL'],
        ['attendance', 'location', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['attendance', 'work_type', "VARCHAR(60) NOT NULL DEFAULT ''"],
        ['attendance', 'work_note', 'TEXT NULL'],
        ['attendance', 'last_stop', 'TINYINT(1) NOT NULL DEFAULT 0'],
        // v9: lesson plans posted by admin, and plans that follow the scheme of work
        ['lesson_plans', 'assignment_id', 'INT UNSIGNED NULL'],
        ['lesson_plans', 'scheme_item_id', 'INT UNSIGNED NULL'],
        // v10: job orders have a due time as well as a date
        ['jobs', 'due_time', 'TIME NULL'],
        // v11: a job closed by its staff because no admin checked it within an hour
        ['jobs', 'self_closed', 'TINYINT(1) NOT NULL DEFAULT 0'],
        // v12: a lesson plan posted for a class on the timetable
        ['lesson_plans', 'class_name', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['lesson_plans', 'slot_id', 'INT UNSIGNED NULL'],
        // v13: a sub admin recommends a decision on a request for more time; only the admin decides
        ['job_extensions', 'recommended_by', 'INT UNSIGNED NULL'],
        ['job_extensions', 'recommendation', "VARCHAR(10) NOT NULL DEFAULT ''"],
        ['job_extensions', 'recommend_note', "VARCHAR(500) NOT NULL DEFAULT ''"],
        ['job_extensions', 'recommended_at', 'DATETIME NULL'],
        // v15: a query can be escalated to a suspension over a date range, with or without pay
        ['staff_queries', 'suspend_from', 'DATE NULL'],
        ['staff_queries', 'suspend_to', 'DATE NULL'],
        ['staff_queries', 'suspend_unpaid', 'TINYINT(1) NOT NULL DEFAULT 0'],
        // v16: laptop specs, accessories handed over, and a repair log for work tools
        ['tools', 'brand', "VARCHAR(60) NOT NULL DEFAULT ''"],
        ['tools', 'model', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['tools', 'processor', "VARCHAR(80) NOT NULL DEFAULT ''"],
        ['tools', 'ram', "VARCHAR(30) NOT NULL DEFAULT ''"],
        ['tools', 'storage', "VARCHAR(40) NOT NULL DEFAULT ''"],
        ['tools', 'os', "VARCHAR(60) NOT NULL DEFAULT ''"],
        ['tools', 'screen', "VARCHAR(20) NOT NULL DEFAULT ''"],
        ['tools', 'accessories', "VARCHAR(300) NOT NULL DEFAULT ''"],
        ['tools', 'supplier', "VARCHAR(120) NOT NULL DEFAULT ''"],
        ['tools', 'warranty_until', 'DATE NULL'],
        ['tool_moves', 'items', "VARCHAR(300) NOT NULL DEFAULT ''"],
        // v18: minutes before the due time to remind people; NULL uses the Settings default, '' turns reminders off
        ['jobs', 'remind_offsets', 'VARCHAR(40) NULL'],
        ['job_tasks', 'remind_offsets', 'VARCHAR(40) NULL'],
        // v20: links (Drive folders, YouTube videos, photo albums) shared on a timeline entry, as a JSON list
        ['job_updates', 'links', 'TEXT NULL'],
        // v22: a locked month the admin has published, so staff see their full breakdown and net pay
        ['pay_locks', 'published_at', 'DATETIME NULL'],
        // v24: which AI answered (claude or openai) and the exact model
        ['ai_runs', 'provider', "VARCHAR(10) NOT NULL DEFAULT 'claude'"],
        ['ai_runs', 'model', "VARCHAR(60) NOT NULL DEFAULT ''"],
        // v25: the Google account a staff member edits company Google Sheets/Docs with (empty = their portal email)
        ['users', 'google_email', "VARCHAR(190) NOT NULL DEFAULT ''"],
        // v26: drafts the AI made in an "Ask AI" chat (run_id is 0 for those)
        ['ai_suggestions', 'chat_id', 'INT UNSIGNED NULL'],
        // v27: who a work doc is open to: 'job' = everyone on its job (and the people it's shared with), 'picked' = only the people it's shared with
        ['work_docs', 'access', "VARCHAR(8) NOT NULL DEFAULT 'job'"],
        // v28: what this staff member may see of their deductions and weekly report (JSON); NULL = the company setting
        ['users', 'portal_visibility', 'TEXT NULL'],
        // v30: staff on leave (leave_to NULL = until further notice) are left off the dashboard, attendance and payment lists
        ['users', 'leave_from', 'DATE NULL'],
        ['users', 'leave_to', 'DATE NULL'],
        ['users', 'leave_note', "VARCHAR(200) NOT NULL DEFAULT ''"],
        // v33: how many items a report's stock count is short of the last handover, for the Work reports list
        ['reports', 'stock_short', 'SMALLINT UNSIGNED NOT NULL DEFAULT 0'],
        // v37: when the person last had the portal open, for "online" in chat
        ['users', 'last_seen_at', 'DATETIME NULL'],
        // v40: proof of work on expenses and funding requests, and the job order the money was spent on
        ['wallet_txns', 'job_id', 'INT UNSIGNED NULL'],
        ['wallet_txns', 'job_outcome', "VARCHAR(10) NOT NULL DEFAULT ''"],
        ['wallet_txns', 'proof_note', 'TEXT NULL'],
        ['fund_requests', 'job_id', 'INT UNSIGNED NULL'],
        ['fund_requests', 'proof_note', 'TEXT NULL'],
    ];
}

/** Create missing tables and columns on any database connection. */
function apply_schema(PDO $pdo): void
{
    foreach (table_sql() as $sql) {
        $pdo->exec($sql);
    }
    $check = $pdo->prepare('SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?');
    foreach (column_sql() as [$table, $col, $def]) {
        $check->execute([$table, $col]);
        if (!(int)$check->fetchColumn()) {
            $pdo->exec("ALTER TABLE `$table` ADD COLUMN `$col` $def");
        }
    }
}
