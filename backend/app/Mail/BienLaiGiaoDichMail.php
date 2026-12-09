<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Queue\SerializesModels;

class BienLaiGiaoDichMail extends Mailable
{
    use Queueable, SerializesModels;

    public array $data;

    public function __construct(array $data)
    {
        $this->data = $data;
    }

    public function build()
    {
        $isNap = ($this->data['loai_giao_dich'] ?? '') === 'NapTien';
        $subject = $isNap
            ? '[DN FOOTBALL] Biên lai nạp tiền ví thành công #' . ($this->data['ma_giao_dich'] ?? '')
            : '[DN FOOTBALL] Biên lai rút tiền ví thành công #' . ($this->data['ma_giao_dich'] ?? '');

        return $this->subject($subject)
            ->view('emails.bien_lai_giao_dich')
            ->with('data', $this->data);
    }
}